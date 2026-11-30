import { normalizeText } from '../parser';
import { resolveRecipient, type RecipientResolution } from '../letters';
import { brPhoneKey, damerauLevenshtein } from '../tasks';
import type { Person } from '../types';

export const SA_DEFAULT_SALDO = 100;
export const SA_LOAN = 10;
export const SA_MIN_BET_PCT = 20;

export function minBet(disponivel: number): number {
  return Math.max(1, Math.ceil((disponivel * SA_MIN_BET_PCT) / 100));
}

export type SaTipo = 'start' | 'join' | 'open' | 'bet' | 'close' | 'reveal' | 'end';
export const SA_TIPOS: SaTipo[] = ['start', 'join', 'open', 'bet', 'close', 'reveal', 'end'];

export interface SaEvent {
  ts: string;
  tipo: SaTipo;
  msgId: string;
  tel: string;
  personId: string;
  nome: string;
  rodada: number;
  categoria: string;
  alvo: string;
  valor: number;
}

export function saEvent(tipo: SaTipo, fields: Partial<Omit<SaEvent, 'tipo'>> = {}): SaEvent {
  return {
    ts: '',
    msgId: '',
    tel: '',
    personId: '',
    nome: '',
    rodada: 0,
    categoria: '',
    alvo: '',
    valor: 0,
    ...fields,
    tipo,
  };
}

export interface SaPlayer {
  key: string;
  tel: string;
  personId: string;
  nome: string;
  saldo: number;
  divida: number;
}

export interface SaBet {
  key: string;
  alvo: string;
  valor: number;
}

export type SaRoundStatus = 'aberta' | 'fechada' | 'revelada' | 'cancelada';

export interface SaRound {
  n: number;
  categoria: string;
  opcoes: string[];
  status: SaRoundStatus;
  bets: Map<string, SaBet>;
  emprestimos: string[];
  vencedores: string[];
  payouts: Map<string, number>;
  devolvida: boolean;
  acumuladoUsado: number;
  acumulou: number;
}

export interface SaGame {
  status: 'off' | 'on' | 'fim';
  saldoInicial: number;
  players: Map<string, SaPlayer>;
  rounds: SaRound[];
  acumulado: Map<string, number>;
  msgIds: Set<string>;
}

export function emptyGame(): SaGame {
  return { status: 'off', saldoInicial: SA_DEFAULT_SALDO, players: new Map(), rounds: [], acumulado: new Map(), msgIds: new Set() };
}

export function replay(events: SaEvent[]): SaGame {
  const game = emptyGame();
  for (const e of events) applyEvent(game, e);
  return game;
}

export function currentRound(game: SaGame): SaRound | undefined {
  return game.rounds[game.rounds.length - 1];
}

function roundAt(game: SaGame, n: number): SaRound | undefined {
  return game.rounds.find((r) => r.n === n);
}

function isPending(r: SaRound): boolean {
  return r.status === 'aberta' || r.status === 'fechada';
}

export function applyEvent(game: SaGame, e: SaEvent): void {
  if (e.msgId) game.msgIds.add(e.msgId);
  switch (e.tipo) {
    case 'start': {
      game.status = 'on';
      game.saldoInicial = e.valor;
      game.players = new Map();
      game.rounds = [];
      game.acumulado = new Map();
      return;
    }
    case 'join': {
      if (game.status !== 'on') return;
      const key = brPhoneKey(e.tel);
      const existing = game.players.get(key);
      if (existing) {
        if (e.nome) existing.nome = e.nome;
        return;
      }
      game.players.set(key, { key, tel: e.tel, personId: e.personId, nome: e.nome, saldo: game.saldoInicial, divida: 0 });
      return;
    }
    case 'open': {
      if (game.status !== 'on' || roundAt(game, e.rodada)) return;
      const emprestimos: string[] = [];
      for (const p of game.players.values()) {
        if (p.saldo <= 0) {
          p.saldo += SA_LOAN;
          p.divida += SA_LOAN;
          emprestimos.push(p.key);
        }
      }
      game.rounds.push({
        n: e.rodada,
        categoria: e.categoria,
        opcoes: decodeList(e.alvo),
        status: 'aberta',
        bets: new Map(),
        emprestimos,
        vencedores: [],
        payouts: new Map(),
        devolvida: false,
        acumuladoUsado: 0,
        acumulou: 0,
      });
      return;
    }
    case 'bet': {
      const r = roundAt(game, e.rodada);
      const p = game.players.get(brPhoneKey(e.tel));
      if (!r || !p || r.status !== 'aberta') return;
      const prev = r.bets.get(p.key);
      if (prev) p.saldo += prev.valor;
      p.saldo -= e.valor;
      r.bets.set(p.key, { key: p.key, alvo: e.alvo, valor: e.valor });
      return;
    }
    case 'close': {
      const r = roundAt(game, e.rodada);
      if (r && r.status === 'aberta') r.status = 'fechada';
      return;
    }
    case 'reveal': {
      const r = roundAt(game, e.rodada);
      if (!r || !isPending(r)) return;
      r.vencedores = decodeList(e.alvo);
      const bets = [...r.bets.values()];
      const carry = carryTotal(game);
      const s = settle(bets, r.vencedores, carry);
      if (s.payouts.size > 0) {
        r.payouts = s.payouts;
        r.acumuladoUsado = carry;
        game.acumulado = new Map();
      } else if (e.valor === 1) {
        r.payouts = refunds(game, bets);
        r.devolvida = bets.length > 0 || carry > 0;
      } else {
        for (const b of bets) game.acumulado.set(b.key, (game.acumulado.get(b.key) ?? 0) + b.valor);
        r.acumulou = pot(bets);
      }
      for (const [key, amount] of r.payouts) {
        const p = game.players.get(key);
        if (p) p.saldo += amount;
      }
      r.status = 'revelada';
      return;
    }
    case 'end': {
      if (game.status !== 'on') return;
      const pending: SaBet[] = [];
      for (const r of game.rounds) {
        if (!isPending(r)) continue;
        pending.push(...r.bets.values());
        r.status = 'cancelada';
      }
      for (const [key, amount] of refunds(game, pending)) {
        const p = game.players.get(key);
        if (p) p.saldo += amount;
      }
      game.status = 'fim';
      return;
    }
  }
}

export function pot(bets: Iterable<SaBet>): number {
  let total = 0;
  for (const b of bets) total += b.valor;
  return total;
}

export function carryTotal(game: SaGame): number {
  let total = 0;
  for (const v of game.acumulado.values()) total += v;
  return total;
}

function refunds(game: SaGame, bets: SaBet[]): Map<string, number> {
  const out = new Map(game.acumulado);
  for (const b of bets) out.set(b.key, (out.get(b.key) ?? 0) + b.valor);
  game.acumulado = new Map();
  return out;
}

export function settle(bets: SaBet[], vencedores: string[], extra = 0): { pote: number; payouts: Map<string, number> } {
  const pote = pot(bets) + extra;
  const winners = bets.filter((b) => vencedores.includes(b.alvo));
  const winSum = pot(winners);
  const payouts = new Map<string, number>();
  if (winSum === 0) return { pote, payouts };
  for (const b of winners) payouts.set(b.key, Math.ceil((b.valor * pote) / winSum));
  return { pote, payouts };
}

export function topEarners(round: SaRound): { keys: string[]; amount: number } | null {
  if (round.status !== 'revelada' || round.devolvida || round.acumulou > 0 || round.payouts.size === 0) return null;
  const amount = Math.max(...round.payouts.values());
  const keys = [...round.payouts.entries()].filter(([, v]) => v === amount).map(([k]) => k);
  return { keys, amount };
}

export type SaBetValue = number | 'tudo';

export interface SaBetText {
  nome: string;
  valor: SaBetValue;
}

function asBetValue(token: string): SaBetValue {
  return token.toLowerCase() === 'tudo' ? 'tudo' : Number(token);
}

export function parseBetText(text: string): SaBetText | null {
  const t = (text ?? '').trim().replace(/\s+/g, ' ');
  const after = t.match(/^(.+?) (\d+|tudo)$/i);
  if (after) return { nome: after[1], valor: asBetValue(after[2]) };
  const before = t.match(/^(\d+|tudo) (.+)$/i);
  if (before) return { nome: before[2], valor: asBetValue(before[1]) };
  return null;
}

export function available(game: SaGame, key: string): number {
  const p = game.players.get(key);
  if (!p) return 0;
  const r = currentRound(game);
  const prev = r && r.status === 'aberta' ? r.bets.get(key)?.valor ?? 0 : 0;
  return p.saldo + prev;
}

export type SaBetCheck =
  | { ok: true; valor: number; prev?: SaBet }
  | { ok: false; error: 'sem_rodada' | 'fechada' | 'minimo' | 'saldo'; disponivel: number; minimo: number };

export function checkBet(game: SaGame, key: string, valor: SaBetValue): SaBetCheck {
  const r = currentRound(game);
  const disponivel = available(game, key);
  const minimo = minBet(disponivel);
  if (!r) return { ok: false, error: 'sem_rodada', disponivel, minimo };
  if (r.status !== 'aberta') return { ok: false, error: 'fechada', disponivel, minimo };
  const v = valor === 'tudo' ? disponivel : valor;
  if (!Number.isInteger(v) || v < minimo) return { ok: false, error: 'minimo', disponivel, minimo };
  if (v > disponivel) return { ok: false, error: 'saldo', disponivel, minimo };
  return { ok: true, valor: v, prev: r.bets.get(key) };
}

export function nominees(people: Person[]): Person[] {
  return people.filter((p) => p.ativo).map((p) => ({ ...p, opt_in: true }));
}

export function resolveNominee(people: Person[], query: string): RecipientResolution {
  return resolveRecipient(nominees(people), '', query);
}

export function encodeList(items: string[]): string {
  return items.some((i) => i.includes(',')) ? JSON.stringify(items) : items.join(',');
}

export function decodeList(raw: string): string[] {
  const t = (raw ?? '').trim();
  if (t.startsWith('[')) {
    try {
      const v = JSON.parse(t);
      if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
    } catch {
      return [];
    }
  }
  return t.split(',').map((x) => x.trim()).filter(Boolean);
}

export type SaOptionResolution =
  | { kind: 'exact' | 'fuzzy'; opcao: string }
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'none' };

const STOPWORDS = new Set(['a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'nas', 'nos', 'com', 'um', 'uma', 'pra', 'para']);

function words(s: string): string[] {
  return s.split(/[^a-z0-9]+/).filter((w) => w && !STOPWORDS.has(w));
}

function pick(list: { o: string }[]): SaOptionResolution | null {
  if (list.length === 1) return { kind: 'fuzzy', opcao: list[0].o };
  if (list.length > 1) return { kind: 'ambiguous', candidates: list.map((x) => x.o) };
  return null;
}

export function resolveOption(opcoes: string[], query: string): SaOptionResolution {
  const q = normalizeText(query);
  if (!q) return { kind: 'none' };
  const all = opcoes.map((o) => ({ o, n: normalizeText(o) }));
  const exact = all.filter((x) => x.n === q);
  if (exact.length === 1) return { kind: 'exact', opcao: exact[0].o };
  if (q.length >= 3) {
    const contains = pick(all.filter((x) => x.n.includes(q) || q.includes(x.n)));
    if (contains) return contains;
  }
  const qw = words(q);
  const close = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && damerauLevenshtein(a, b) <= (Math.min(a.length, b.length) >= 7 ? 2 : 1));
  const scored = all.map((x) => ({ ...x, s: qw.filter((w) => words(x.n).some((t) => close(w, t))).length }));
  const best = Math.max(0, ...scored.map((x) => x.s));
  if (best > 0) return pick(scored.filter((x) => x.s === best))!;
  const dist = all.map((x) => ({ ...x, d: damerauLevenshtein(q, x.n) }));
  const near = dist.filter((x) => x.d <= Math.max(1, Math.floor(x.n.length / 3)));
  const min = Math.min(...near.map((x) => x.d));
  return pick(near.filter((x) => x.d === min)) ?? { kind: 'none' };
}

export interface SaStanding {
  player: SaPlayer;
  total: number;
  pos: number;
}

export function pendingStake(game: SaGame, key: string): number {
  let total = 0;
  for (const r of game.rounds) {
    if (!isPending(r)) continue;
    total += r.bets.get(key)?.valor ?? 0;
  }
  return total;
}

export function standings(game: SaGame): SaStanding[] {
  const rows = [...game.players.values()].map((player) => ({
    player,
    total: player.saldo + pendingStake(game, player.key) - player.divida,
    pos: 0,
  }));
  rows.sort(
    (a, b) =>
      b.total - a.total ||
      (normalizeText(a.player.nome) < normalizeText(b.player.nome) ? -1 : normalizeText(a.player.nome) > normalizeText(b.player.nome) ? 1 : 0) ||
      (a.player.key < b.player.key ? -1 : a.player.key > b.player.key ? 1 : 0),
  );
  rows.forEach((row, i) => {
    row.pos = i > 0 && rows[i - 1].total === row.total ? rows[i - 1].pos : i + 1;
  });
  return rows;
}

export interface SaStats {
  vidente: { keys: string[]; acertos: number } | null;
  zebra: { key: string; mult: number; categoria: string } | null;
  tombo: { key: string; valor: number; categoria: string } | null;
}

export function endStats(game: SaGame): SaStats {
  const acertos = new Map<string, number>();
  let zebra: SaStats['zebra'] = null;
  let tombo: SaStats['tombo'] = null;
  for (const r of game.rounds) {
    if (r.status !== 'revelada' || r.devolvida) continue;
    for (const b of r.bets.values()) {
      const payout = r.payouts.get(b.key);
      if (payout !== undefined) {
        acertos.set(b.key, (acertos.get(b.key) ?? 0) + 1);
        const mult = payout / b.valor;
        if (!zebra || mult > zebra.mult) zebra = { key: b.key, mult, categoria: r.categoria };
      } else if (!tombo || b.valor > tombo.valor) {
        tombo = { key: b.key, valor: b.valor, categoria: r.categoria };
      }
    }
  }
  let vidente: SaStats['vidente'] = null;
  if (acertos.size > 0) {
    const best = Math.max(...acertos.values());
    vidente = { keys: [...acertos.entries()].filter(([, v]) => v === best).map(([k]) => k), acertos: best };
  }
  return { vidente, zebra, tombo };
}

export interface SaSheetRow {
  row: number;
  values: Record<string, string>;
}

export interface SaCategory {
  row: number;
  ordem: number;
  categoria: string;
  opcoes: string[];
  vencedores: string[];
  vencedorInvalido: boolean;
}

export interface SaSheet {
  categories: SaCategory[];
  problems: number[];
}

function matchWinner(pool: Person[], name: string): string | null {
  const q = normalizeText(name);
  const hits = pool.filter((p) => normalizeText(p.nome) === q || normalizeText(p.person_id) === q);
  return hits.length === 1 ? hits[0].person_id : null;
}

function matchOption(opcoes: string[], name: string): string | null {
  const q = normalizeText(name);
  const hits = opcoes.filter((o) => normalizeText(o) === q);
  if (hits.length === 1) return hits[0];
  const i = Number(q);
  return Number.isInteger(i) && i >= 1 && i <= opcoes.length ? opcoes[i - 1] : null;
}

function isChecked(v: string | undefined): boolean {
  return ['true', 'verdadeiro', 'sim', 'x', '1'].includes(normalizeText(v ?? ''));
}

function parseOptions(raw: string | undefined): string[] {
  const out: string[] = [];
  for (const part of (raw ?? '').split(/[;\n]/)) {
    const o = part.trim().replace(/\s+/g, ' ');
    if (o && !out.some((x) => normalizeText(x) === normalizeText(o))) out.push(o);
  }
  return out;
}

export function parseSheet(rows: SaSheetRow[], people: Person[]): SaSheet {
  const pool = nominees(people);
  const categories: SaCategory[] = [];
  const problems: number[] = [];
  const seen = new Set<number>();
  for (const { row, values } of rows) {
    const ordem = Number((values['ordem'] ?? '').trim());
    const categoria = (values['categoria'] ?? '').trim();
    const names = Object.keys(values)
      .filter((k) => k.startsWith('vencedor'))
      .sort()
      .map((k) => (values[k] ?? '').trim())
      .filter(Boolean);
    if (!categoria && names.length === 0) continue;
    const opcoes = parseOptions(values['opcoes']);
    const livre = isChecked(values['livre']) || opcoes.length > 0;
    if (!Number.isInteger(ordem) || ordem < 1 || !categoria || seen.has(ordem) || (livre && opcoes.length < 2)) {
      problems.push(row);
      continue;
    }
    seen.add(ordem);
    const ids = names.map((n) => (livre ? matchOption(opcoes, n) : matchWinner(pool, n)));
    const valid = ids.filter((id): id is string => id !== null);
    const vencedorInvalido = names.length === 0 || valid.length !== names.length;
    categories.push({ row, ordem, categoria, opcoes, vencedores: vencedorInvalido ? [] : [...new Set(valid)], vencedorInvalido });
  }
  categories.sort((a, b) => a.ordem - b.ordem);
  return { categories, problems };
}
