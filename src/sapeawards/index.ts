import { env } from '../config';
import { logger } from '../logger';
import { loadPeople } from '../sheets';
import { sendTextNow } from '../whatsapp';
import { normalizeText, parseMessage } from '../parser';
import { brPhoneKey, findPersonByPhone, onlyDigits } from '../tasks';
import { sleep } from '../time';
import type { IncomingMessage, Person } from '../types';
import {
  SA_DEFAULT_SALDO,
  applyEvent,
  carryTotal,
  checkBet,
  currentRound,
  endStats,
  parseBetText,
  parseSheet,
  pot,
  replay,
  resolveNominee,
  saEvent,
  standings,
  topEarners,
  type SaBetText,
  type SaEvent,
  type SaGame,
  type SaPlayer,
  type SaSheet,
  type SaTipo,
} from './game';
import { appendSaEvents, loadSaEvents, loadSecretRows } from './store';
import * as M from './messages';

const PEOPLE_TTL_MS = 5 * 60_000;
const PEOPLE_TIMEOUT_MS = 10_000;
const RETRY_DELAY_MS = 1_000;
const STATE_RETRY_MS = 60_000;
const SEND_CONCURRENCY = 8;
const NAME_MAX = 30;
const SEEN_MAX = 2000;

interface Outgoing {
  to: string;
  body: string;
  nome?: string;
}

interface Plan {
  msgs: Outgoing[];
  admin?: { to: string; body: (failed: string[]) => string };
}

interface State {
  events: SaEvent[];
  game: SaGame;
}

let state: State | null = null;
let stateFailAt = 0;
let peopleCache: { at: number; people: Person[] } | null = null;
let lock: Promise<unknown> = Promise.resolve();
let delivery: Promise<unknown> = Promise.resolve();
const seen = new Set<string>();

export function sapeAwardsEnabled(): boolean {
  return Boolean(env.SAPEAWARDS_SPREADSHEET_ID);
}

export async function withoutSapeAwards(msgs: IncomingMessage[]): Promise<IncomingMessage[]> {
  if (!sapeAwardsEnabled()) return msgs;
  const rest: IncomingMessage[] = [];
  for (const m of msgs) {
    if (!(await handleSapeAwards(m))) rest.push(m);
  }
  return rest;
}

export async function handleSapeAwards(msg: IncomingMessage): Promise<boolean> {
  if (!sapeAwardsEnabled() || msg.type !== 'text') return false;
  let plan: Plan | null;
  try {
    plan = await serialize(() => route(msg));
  } catch (err) {
    logger.error('SapeAwards: falha ao tratar mensagem; seguindo o fluxo normal.', { error: (err as Error).message });
    return false;
  }
  if (!plan) return false;
  try {
    await deliver(plan);
  } catch (err) {
    logger.error('SapeAwards: falha ao enviar mensagens.', { error: (err as Error).message });
  }
  return true;
}

function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn);
  lock = run.then(() => undefined, () => undefined);
  return run;
}

function remember(id: string): void {
  if (!id) return;
  seen.add(id);
  if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value as string);
}

function reply(to: string, body: string): Plan {
  return { msgs: [{ to, body }] };
}

function adminKeys(): string[] {
  return env.ADMIN_PHONES.split(',').map((s) => brPhoneKey(s)).filter(Boolean);
}

function cleanName(s: string | undefined): string {
  return (s ?? '').replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
}

function ev(tipo: SaTipo, msg: IncomingMessage, fields: Partial<Omit<SaEvent, 'tipo'>> = {}): SaEvent {
  return saEvent(tipo, { ts: new Date().toISOString(), msgId: msg.id ?? '', ...fields });
}

async function getState(force: boolean): Promise<State> {
  if (state) return state;
  if (!force && Date.now() - stateFailAt < STATE_RETRY_MS) {
    throw new Error('aba SapeAwards indisponível (falha recente ao carregar)');
  }
  try {
    const events = await loadSaEvents();
    state = { events, game: replay(events) };
    return state;
  } catch (err) {
    stateFailAt = Date.now();
    throw err;
  }
}

async function getPeople(): Promise<Person[]> {
  if (peopleCache && Date.now() - peopleCache.at < PEOPLE_TTL_MS) return peopleCache.people;
  const people = await Promise.race([
    loadPeople(),
    sleep(PEOPLE_TIMEOUT_MS).then((): never => {
      throw new Error('tempo esgotado ao ler Pessoas');
    }),
  ]);
  peopleCache = { at: Date.now(), people };
  return people;
}

async function readSheet(): Promise<SaSheet | null> {
  try {
    const [rows, people] = await Promise.all([loadSecretRows(), getPeople()]);
    return parseSheet(rows, people);
  } catch (err) {
    logger.error('SapeAwards: falha ao ler a planilha secreta.', { error: (err as Error).message });
    return null;
  }
}

async function commit(st: State, events: SaEvent[]): Promise<boolean> {
  try {
    await appendSaEvents(events);
  } catch (err) {
    logger.error('SapeAwards: falha ao gravar evento.', { error: (err as Error).message, tipos: events.map((e) => e.tipo).join(',') });
    state = null;
    return false;
  }
  for (const e of events) {
    st.events.push(e);
    applyEvent(st.game, e);
  }
  return true;
}

async function route(msg: IncomingMessage): Promise<Plan | null> {
  const text = msg.text?.body ?? '';
  const norm = normalizeText(text);
  const first = norm.split(' ')[0];
  const isAdminCmd = first === 'sa' && adminKeys().includes(brPhoneKey(msg.from));
  if (first === 'sa' && !isAdminCmd) return null;

  let st: State;
  try {
    st = await getState(isAdminCmd);
  } catch (err) {
    if (!isAdminCmd) throw err;
    logger.error('SapeAwards: falha ao carregar a aba de eventos.', { error: (err as Error).message });
    return reply(msg.from, M.saveError());
  }
  if (msg.id && (seen.has(msg.id) || st.game.msgIds.has(msg.id))) return { msgs: [] };

  let plan: Plan | null;
  if (isAdminCmd) {
    try {
      plan = await admin(msg, norm, st);
    } catch (err) {
      logger.error('SapeAwards: erro no comando de admin.', { error: (err as Error).message });
      plan = reply(msg.from, M.saveError());
    }
  } else {
    plan = await player(msg, text, norm, first, st);
  }
  if (plan) remember(msg.id);
  return plan;
}

async function player(msg: IncomingMessage, text: string, norm: string, first: string, st: State): Promise<Plan | null> {
  const game = st.game;
  if (game.status !== 'on') return null;
  const people = await getPeople();
  const me = game.players.get(brPhoneKey(msg.from));
  const resident = findPersonByPhone(people, msg.from);

  if (first === 'entrar') return join(msg, text, st, resident, me);
  if (!me) return resident ? null : reply(msg.from, M.notJoined());
  if (resident && parseMessage(text).type !== 'unknown') return null;
  if (norm === 'saldo') return reply(msg.from, M.balance(me, currentRound(game), currentBetName(game, me, people)));

  const bet = parseBetText(text);
  if (bet) {
    const plan = await placeBet(msg, bet, st, people, me, Boolean(resident));
    if (plan) return plan;
  }
  return resident ? null : reply(msg.from, M.playerHelp());
}

function currentBetName(game: SaGame, me: SaPlayer, people: Person[]): string | null {
  const alvo = currentRound(game)?.bets.get(me.key)?.alvo;
  if (!alvo) return null;
  return people.find((p) => p.person_id === alvo)?.nome ?? null;
}

async function join(msg: IncomingMessage, text: string, st: State, resident: Person | undefined, me: SaPlayer | undefined): Promise<Plan> {
  const arg = cleanName(text.trim().split(/\s+/).slice(1).join(' '));
  if (me) {
    if (arg && !me.personId && arg !== me.nome) {
      if (!(await commit(st, [ev('join', msg, { tel: msg.from, nome: arg })]))) return reply(msg.from, M.saveError());
      return reply(msg.from, M.renamed(arg));
    }
    return reply(msg.from, M.alreadyIn(me));
  }
  const nome = resident
    ? resident.nome
    : arg || cleanName(msg.profileName) || `Convidado ${onlyDigits(msg.from).slice(-4)}`;
  const event = ev('join', msg, { tel: msg.from, personId: resident?.person_id ?? '', nome });
  if (!(await commit(st, [event]))) return reply(msg.from, M.saveError());
  return reply(msg.from, M.joined(nome, st.game.saldoInicial, !resident, currentRound(st.game)));
}

async function placeBet(
  msg: IncomingMessage,
  bet: SaBetText,
  st: State,
  people: Person[],
  me: SaPlayer,
  resident: boolean,
): Promise<Plan | null> {
  const game = st.game;
  const round = currentRound(game);
  const res = resolveNominee(people, bet.nome);
  if (!round || round.status !== 'aberta') {
    return res.kind === 'exact' || res.kind === 'fuzzy' ? reply(msg.from, M.betsClosed()) : null;
  }
  if (res.kind === 'none') return resident ? null : reply(msg.from, M.nomineeNotFound(bet.nome));
  if (res.kind === 'ambiguous') {
    return reply(msg.from, M.nomineeAmbiguous(res.candidates.map((c) => c.nome), String(bet.valor)));
  }
  const check = checkBet(game, me.key, bet.valor);
  if (!check.ok) return reply(msg.from, M.betError(check));
  const event = ev('bet', msg, { tel: me.tel, rodada: round.n, alvo: res.person.person_id, valor: check.valor });
  if (!(await commit(st, [event]))) return reply(msg.from, M.saveError());
  return reply(msg.from, M.betPlaced(res.person.nome, check.valor, me.saldo, Boolean(check.prev)));
}

function broadcast(game: SaGame, body: (p: SaPlayer) => string, adminTo: string, adminBody: (sent: number, failed: string[]) => string): Plan {
  const players = [...game.players.values()];
  return {
    msgs: players.map((p) => ({ to: p.tel, body: body(p), nome: p.nome })),
    admin: { to: adminTo, body: (failed) => adminBody(players.length, failed) },
  };
}

function adminPrefix(game: SaGame, adminTo: string, content: () => string): string {
  return game.players.has(brPhoneKey(adminTo)) ? '' : `${content()}\n\n`;
}

async function admin(msg: IncomingMessage, norm: string, st: State): Promise<Plan> {
  const [, sub = '', arg = ''] = norm.split(' ');
  switch (sub) {
    case 'start':
      return adminStart(msg, arg, st);
    case 'next':
    case 'proxima':
      return adminNext(msg, st);
    case 'fechar':
    case 'close':
      return adminClose(msg, st);
    case 'reveal':
    case 'revelar':
      return adminReveal(msg, st);
    case 'leaderboard':
    case 'ranking':
      return adminLeaderboard(msg, st);
    case 'end':
    case 'fim':
      return adminEnd(msg, st);
    case 'status':
      return reply(msg.from, M.status(st.game, await readSheet()));
    default:
      return reply(msg.from, M.adminUsage());
  }
}

async function adminStart(msg: IncomingMessage, arg: string, st: State): Promise<Plan> {
  if (st.game.status === 'on') return reply(msg.from, M.alreadyRunning());
  const saldo = arg ? Number(arg) : SA_DEFAULT_SALDO;
  if (!Number.isInteger(saldo) || saldo < 1) return reply(msg.from, M.adminUsage());
  if (!(await commit(st, [ev('start', msg, { valor: saldo })]))) return reply(msg.from, M.saveError());
  peopleCache = null;
  return reply(msg.from, M.started(saldo));
}

async function adminNext(msg: IncomingMessage, st: State): Promise<Plan> {
  const game = st.game;
  if (game.status !== 'on') return reply(msg.from, M.notRunning());
  const cur = currentRound(game);
  const resend = cur?.status === 'aberta' && cur.bets.size === 0;
  if (cur && !resend && (cur.status === 'aberta' || cur.status === 'fechada')) return reply(msg.from, M.roundPending(cur));
  peopleCache = null;
  const sheet = await readSheet();
  if (!sheet) return reply(msg.from, M.sheetError());
  if (resend && cur) {
    const total = sheet.categories.length;
    const acumulado = carryTotal(game);
    return broadcast(game, (p) => M.roundOpened(cur, total, p, acumulado), msg.from, (sent, failed) => M.adminDone(`Aviso da categoria ${cur.n} reenviado.`, sent, failed));
  }
  if (sheet.problems.length) return reply(msg.from, M.sheetRowProblem(sheet.problems[0]));
  const n = game.rounds.length + 1;
  const cat = sheet.categories[n - 1];
  if (!cat) return reply(msg.from, M.noMoreCategories(sheet.categories.length));
  if (!(await commit(st, [ev('open', msg, { rodada: n, categoria: cat.categoria })]))) return reply(msg.from, M.saveError());
  const round = currentRound(game)!;
  const total = sheet.categories.length;
  const acumulado = carryTotal(game);
  return broadcast(game, (p) => M.roundOpened(round, total, p, acumulado), msg.from, (sent, failed) => M.adminDone(M.adminOpened(round, total), sent, failed));
}

async function adminClose(msg: IncomingMessage, st: State): Promise<Plan> {
  const game = st.game;
  if (game.status !== 'on') return reply(msg.from, M.notRunning());
  const cur = currentRound(game);
  if (!cur || cur.status !== 'aberta') return reply(msg.from, M.noOpenRound());
  if (!(await commit(st, [ev('close', msg, { rodada: cur.n })]))) return reply(msg.from, M.saveError());
  const acumulado = carryTotal(game);
  const pote = pot(cur.bets.values()) + acumulado;
  return broadcast(game, () => M.roundClosed(cur, pote, acumulado), msg.from, (sent, failed) => M.adminDone(M.adminClosed(cur, pote), sent, failed));
}

async function adminReveal(msg: IncomingMessage, st: State): Promise<Plan> {
  const game = st.game;
  if (game.status !== 'on') return reply(msg.from, M.notRunning());
  const cur = currentRound(game);
  if (!cur || (cur.status !== 'aberta' && cur.status !== 'fechada')) return reply(msg.from, M.noRoundToReveal());
  const sheet = await readSheet();
  if (!sheet) return reply(msg.from, M.sheetError());
  const cat = sheet.categories[cur.n - 1];
  if (!cat || cat.categoria !== cur.categoria) return reply(msg.from, M.sheetChanged());
  if (cat.vencedorInvalido) return reply(msg.from, M.winnerProblem(cat.row));
  const people = await getPeople();
  const events: SaEvent[] = [];
  if (cur.status === 'aberta') events.push(ev('close', msg, { rodada: cur.n }));
  const final = cur.n === sheet.categories.length ? 1 : 0;
  events.push(ev('reveal', msg, { rodada: cur.n, alvo: cat.vencedores.join(','), valor: final }));
  if (!(await commit(st, events))) return reply(msg.from, M.saveError());
  const winnerNames = cur.vencedores.map((id) => people.find((p) => p.person_id === id)?.nome ?? id);
  const top = topEarners(cur);
  const topInfo = top ? { names: top.keys.map((k) => game.players.get(k)?.nome ?? '?'), amount: top.amount } : null;
  const acumulado = carryTotal(game);
  return broadcast(
    game,
    (p) => M.revealed(cur, winnerNames, topInfo, acumulado, p),
    msg.from,
    (sent, failed) => adminPrefix(game, msg.from, () => M.revealed(cur, winnerNames, topInfo, acumulado)) + M.adminDone('Categoria revelada.', sent, failed),
  );
}

async function adminLeaderboard(msg: IncomingMessage, st: State): Promise<Plan> {
  const game = st.game;
  if (game.status === 'off') return reply(msg.from, M.notRunning());
  const rows = standings(game);
  return broadcast(
    game,
    (p) => M.leaderboard(rows, p),
    msg.from,
    (sent, failed) => adminPrefix(game, msg.from, () => M.leaderboard(rows, undefined)) + M.adminDone('Ranking enviado.', sent, failed),
  );
}

async function adminEnd(msg: IncomingMessage, st: State): Promise<Plan> {
  const game = st.game;
  if (game.status !== 'on') return reply(msg.from, M.notRunning());
  if (!(await commit(st, [ev('end', msg)]))) return reply(msg.from, M.saveError());
  const rows = standings(game);
  const stats = endStats(game);
  const nameOf = (key: string) => game.players.get(key)?.nome ?? '?';
  return broadcast(
    game,
    (p) => M.final(rows, stats, p, nameOf),
    msg.from,
    (sent, failed) => adminPrefix(game, msg.from, () => M.final(rows, stats, undefined, nameOf)) + M.adminDone('Jogo encerrado.', sent, failed),
  );
}

async function sendAll(msgs: Outgoing[]): Promise<string[]> {
  const failed: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < msgs.length) {
      const o = msgs[next++];
      let r = await sendTextNow(o.to, o.body);
      if (!r.ok) {
        await sleep(RETRY_DELAY_MS);
        r = await sendTextNow(o.to, o.body);
      }
      if (!r.ok) failed.push(o.nome ?? 'participante');
    }
  };
  await Promise.all(Array.from({ length: Math.min(SEND_CONCURRENCY, msgs.length) }, worker));
  return failed;
}

async function deliver(plan: Plan): Promise<void> {
  const run = async () => {
    const failed = await sendAll(plan.msgs);
    if (failed.length) logger.warn(`SapeAwards: ${failed.length} de ${plan.msgs.length} mensagens não enviadas.`);
    if (plan.admin) {
      const r = await sendTextNow(plan.admin.to, plan.admin.body(failed));
      if (!r.ok) logger.warn('SapeAwards: resposta ao admin não enviada.');
    }
  };
  if (!plan.admin) return run();
  const p = delivery.then(run);
  delivery = p.then(() => undefined, () => undefined);
  return p;
}
