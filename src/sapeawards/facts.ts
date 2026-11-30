import { brPhoneKey } from '../tasks';
import { applyEvent, emptyGame, standings, type SaEvent, type SaGame } from './game';

interface BetRec {
  key: string;
  n: number;
  valor: number;
  antes: number;
  acertou: boolean;
  payout: number;
  self: boolean;
  zebra: boolean;
  favorito: boolean;
}

interface Hist {
  game: SaGame;
  bets: BetRec[];
  trocas: Map<string, number>;
  minTotal: Map<string, number>;
  liderPico: Map<string, number>;
  primeiroZerado: { keys: string[]; n: number } | null;
}

interface PlayerStats {
  apostas: number;
  acertos: number;
  volume: number;
  retorno: number;
  maxAcertos: number;
  maxErros: number;
  maiorPerda: number;
  maiorPerdaPct: number;
  maiorAllIn: number;
  noFavorito: number;
  lucroZebra: number;
  emSi: number;
  perdidoEmSi: number;
}

const ZEBRA_SHARE = 0.25;
const MAX_TIED = 3;

function history(events: SaEvent[]): Hist {
  const game = emptyGame();
  let h: Hist = fresh(game);
  const palpites = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.tipo === 'start') {
      applyEvent(game, e);
      h = fresh(game);
      palpites.clear();
      continue;
    }
    if (e.tipo === 'bet') {
      applyEvent(game, e);
      const key = brPhoneKey(e.tel);
      const r = game.rounds.find((x) => x.n === e.rodada);
      if (r?.bets.get(key)?.alvo !== e.alvo) continue;
      const id = `${e.rodada}|${key}`;
      const set = palpites.get(id) ?? new Set<string>();
      if (set.size > 0 && !set.has(e.alvo)) h.trocas.set(key, (h.trocas.get(key) ?? 0) + 1);
      set.add(e.alvo);
      palpites.set(id, set);
      continue;
    }
    if (e.tipo !== 'reveal') {
      applyEvent(game, e);
      continue;
    }
    const r = game.rounds.find((x) => x.n === e.rodada);
    const pending = !!r && (r.status === 'aberta' || r.status === 'fechada');
    const antes = new Map<string, number>();
    if (r && pending) for (const b of r.bets.values()) antes.set(b.key, (game.players.get(b.key)?.saldo ?? 0) + b.valor);
    applyEvent(game, e);
    if (!r || !pending || r.status !== 'revelada') continue;
    if (!r.devolvida) record(h, r.n, [...r.bets.values()], r.vencedores, r.payouts, antes);
    snapshot(h, r.n);
  }
  return h;
}

function fresh(game: SaGame): Hist {
  return { game, bets: [], trocas: new Map(), minTotal: new Map(), liderPico: new Map(), primeiroZerado: null };
}

function record(
  h: Hist,
  n: number,
  bets: { key: string; alvo: string; valor: number }[],
  vencedores: string[],
  payouts: Map<string, number>,
  antes: Map<string, number>,
) {
  const pote = bets.reduce((s, b) => s + b.valor, 0);
  const porAlvo = new Map<string, number>();
  for (const b of bets) porAlvo.set(b.alvo, (porAlvo.get(b.alvo) ?? 0) + b.valor);
  const topo = Math.max(0, ...porAlvo.values());
  for (const b of bets) {
    const p = h.game.players.get(b.key);
    const acertou = vencedores.includes(b.alvo);
    const fatia = pote > 0 ? (porAlvo.get(b.alvo) ?? 0) / pote : 0;
    h.bets.push({
      key: b.key,
      n,
      valor: b.valor,
      antes: Math.max(b.valor, antes.get(b.key) ?? b.valor),
      acertou,
      payout: acertou ? payouts.get(b.key) ?? 0 : 0,
      self: !!p?.personId && p.personId === b.alvo,
      zebra: acertou && fatia <= ZEBRA_SHARE,
      favorito: (porAlvo.get(b.alvo) ?? 0) === topo,
    });
  }
}

function snapshot(h: Hist, n: number) {
  const rows = standings(h.game);
  for (const row of rows) {
    const k = row.player.key;
    h.minTotal.set(k, Math.min(h.minTotal.get(k) ?? row.total, row.total));
    if (row.pos === 1) h.liderPico.set(k, Math.max(h.liderPico.get(k) ?? row.total, row.total));
  }
  if (!h.primeiroZerado) {
    const zerados = rows.filter((r) => r.player.saldo <= 0).map((r) => r.player.key);
    if (zerados.length) h.primeiroZerado = { keys: zerados, n };
  }
}

function statsByPlayer(h: Hist): Map<string, PlayerStats> {
  const out = new Map<string, PlayerStats>();
  const streak = new Map<string, { a: number; e: number }>();
  for (const b of h.bets) {
    const s = out.get(b.key) ?? {
      apostas: 0, acertos: 0, volume: 0, retorno: 0, maxAcertos: 0, maxErros: 0, maiorPerda: 0,
      maiorPerdaPct: 0, maiorAllIn: 0, noFavorito: 0, lucroZebra: 0, emSi: 0, perdidoEmSi: 0,
    };
    const st = streak.get(b.key) ?? { a: 0, e: 0 };
    s.apostas += 1;
    s.volume += b.valor;
    s.retorno += b.payout;
    s.maiorAllIn = Math.max(s.maiorAllIn, b.valor / b.antes);
    if (b.favorito) s.noFavorito += 1;
    if (b.self) s.emSi += b.valor;
    if (b.acertou) {
      s.acertos += 1;
      st.a += 1;
      st.e = 0;
      if (b.zebra) s.lucroZebra += b.payout - b.valor;
    } else {
      st.e += 1;
      st.a = 0;
      s.maiorPerda = Math.max(s.maiorPerda, b.valor);
      s.maiorPerdaPct = Math.max(s.maiorPerdaPct, b.valor / b.antes);
      if (b.self) s.perdidoEmSi += b.valor;
    }
    s.maxAcertos = Math.max(s.maxAcertos, st.a);
    s.maxErros = Math.max(s.maxErros, st.e);
    out.set(b.key, s);
    streak.set(b.key, st);
  }
  return out;
}

interface Pick {
  keys: string[];
  valor: string;
}

function best(entries: [string, number][], dir: 'max' | 'min', ok: (v: number) => boolean, fmt: (v: number) => string): Pick | null {
  const valid = entries.filter(([, v]) => Number.isFinite(v) && ok(v));
  if (!valid.length) return null;
  const target = dir === 'max' ? Math.max(...valid.map(([, v]) => v)) : Math.min(...valid.map(([, v]) => v));
  const keys = valid.filter(([, v]) => Math.abs(v - target) < 1e-9).map(([k]) => k);
  if (keys.length > MAX_TIED) return null;
  return { keys, valor: fmt(target) };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const moedas = (v: number) => `${v} SarraCoins`;
const sinal = (v: number) => `${v > 0 ? '+' : ''}${v} SarraCoins`;

interface Ctx {
  h: Hist;
  stats: [string, PlayerStats][];
  net: Map<string, number>;
  total: Map<string, number>;
  lider: Set<string>;
}

interface Fact {
  titulo: string;
  descricao: string;
  run: (c: Ctx) => Pick | null;
}

const per = (c: Ctx, f: (s: PlayerStats, key: string) => number, minApostas = 1): [string, number][] =>
  c.stats.filter(([, s]) => s.apostas >= minApostas).map(([k, s]) => [k, f(s, k)]);

const FACTS: Fact[] = [
  { titulo: 'Warren Buffett', descricao: 'maior lucro líquido', run: (c) => best([...c.net], 'max', (v) => v > 0, sinal) },
  { titulo: 'Vidente', descricao: 'maior porcentagem de acertos', run: (c) => best(per(c, (s) => s.acertos / s.apostas, 3), 'max', (v) => v > 0, pct) },
  { titulo: 'Profeta do Apocalipse', descricao: 'mais erros seguidos', run: (c) => best(per(c, (s) => s.maxErros), 'max', (v) => v >= 3, (v) => `${v} seguidos`) },
  { titulo: 'Faria Limer', descricao: 'maior volume apostado', run: (c) => best(per(c, (s) => s.volume), 'max', (v) => v > 0, moedas) },
  { titulo: 'Convicção sem Evidências', descricao: 'maior aposta perdida', run: (c) => best(per(c, (s) => s.maiorPerda), 'max', (v) => v > 0, moedas) },
  { titulo: 'Herdeiro de Dívidas', descricao: 'maior prejuízo líquido', run: (c) => best([...c.net], 'min', (v) => v < 0, sinal) },
  { titulo: 'Mão de Midas', descricao: 'mais acertos seguidos', run: (c) => best(per(c, (s) => s.maxAcertos), 'max', (v) => v >= 2, (v) => `${v} seguidos`) },
  { titulo: 'All-in ou Nada', descricao: 'maior parte do patrimônio numa aposta só', run: (c) => best(per(c, (s) => s.maiorAllIn), 'max', (v) => v >= 0.5, pct) },
  { titulo: 'Aposta de Schrödinger', descricao: 'mais trocas de palpite na mesma categoria', run: (c) => best([...c.h.trocas], 'max', (v) => v >= 1, (v) => `${v} ${v === 1 ? 'troca' : 'trocas'}`) },
  { titulo: 'Rei das Zebras', descricao: 'maior lucro com palpites que tinham menos de 25% do pote', run: (c) => best(per(c, (s) => s.lucroZebra), 'max', (v) => v > 0, sinal) },
  { titulo: 'Patrimônio em Chamas', descricao: 'maior parte do patrimônio perdida numa aposta só', run: (c) => best(per(c, (s) => s.maiorPerdaPct), 'max', (v) => v >= 0.3, pct) },
  { titulo: 'Efeito Manada', descricao: 'mais apostas no favorito do pote', run: (c) => best(per(c, (s) => s.noFavorito / s.apostas, 3), 'max', (v) => v > 0.5, pct) },
  { titulo: 'Oráculo Reverso', descricao: 'maior porcentagem de erros', run: (c) => best(per(c, (s) => 1 - s.acertos / s.apostas, 3), 'max', (v) => v > 0, pct) },
  { titulo: 'Autofinanciamento', descricao: 'mais SarraCoins apostadas em si mesmo', run: (c) => best(per(c, (s) => s.emSi), 'max', (v) => v > 0, moedas) },
  { titulo: 'Inimigo do Consenso', descricao: 'mais apostas contra o favorito do pote', run: (c) => best(per(c, (s) => 1 - s.noFavorito / s.apostas, 3), 'max', (v) => v > 0.5, pct) },
  { titulo: 'Rentista', descricao: 'maior lucro por aposta', run: (c) => best(per(c, (s, k) => Math.round((c.net.get(k) ?? 0) / s.apostas)), 'max', (v) => v > 0, (v) => `${sinal(v)} por aposta`) },
  { titulo: 'Falência Relâmpago', descricao: 'primeiro a zerar o saldo', run: (c) => (c.h.primeiroZerado ? { keys: c.h.primeiroZerado.keys.slice(0, MAX_TIED), valor: `na categoria ${c.h.primeiroZerado.n}` } : null) },
  { titulo: 'Investidor de Taubaté', descricao: 'maior volume apostado e mesmo assim no prejuízo', run: (c) => best(per(c, (s, k) => ((c.net.get(k) ?? 0) < 0 ? s.volume : 0)), 'max', (v) => v > 0, moedas) },
  { titulo: 'Narcisismo Financeiro', descricao: 'maior prejuízo apostando em si mesmo', run: (c) => best(per(c, (s) => s.perdidoEmSi), 'max', (v) => v > 0, (v) => sinal(-v)) },
  { titulo: 'Ressuscitado', descricao: 'maior recuperação depois do fundo do poço', run: (c) => best([...c.total].filter(([k]) => (c.h.minTotal.get(k) ?? Infinity) < c.h.game.saldoInicial).map(([k, t]) => [k, t - (c.h.minTotal.get(k) ?? t)]), 'max', (v) => v >= 10, sinal) },
  { titulo: 'Titanic', descricao: 'maior queda depois de liderar o ranking', run: (c) => best([...c.h.liderPico].filter(([k]) => !c.lider.has(k)).map(([k, pico]) => [k, pico - (c.total.get(k) ?? pico)]), 'max', (v) => v > 0, (v) => sinal(-v)) },
  { titulo: 'CLT das Apostas', descricao: 'mais apostas feitas', run: (c) => best(per(c, (s) => s.apostas), 'max', (v) => v >= 2, (v) => `${v} apostas`) },
  { titulo: 'Pequeno Investidor', descricao: 'menor aposta média', run: (c) => best(per(c, (s) => Math.round(s.volume / s.apostas), 2), 'min', (v) => v > 0, moedas) },
  { titulo: 'Inimigo da Matemática', descricao: 'pior retorno sobre o que apostou', run: (c) => best(per(c, (s) => (s.retorno - s.volume) / s.volume, 2), 'min', (v) => v < 0, pct) },
  { titulo: 'Economista de Boteco', descricao: 'mais apostas sem acertar nenhuma', run: (c) => best(per(c, (s) => (s.acertos === 0 ? s.apostas : 0)), 'max', (v) => v >= 3, (v) => `${v} apostas`) },
];

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

export function funFact(events: SaEvent[], rodada: number): string | null {
  const h = history(events);
  const rows = standings(h.game);
  const ctx: Ctx = {
    h,
    stats: [...statsByPlayer(h)],
    net: new Map(rows.map((r) => [r.player.key, r.total - h.game.saldoInicial])),
    total: new Map(rows.map((r) => [r.player.key, r.total])),
    lider: new Set(rows.filter((r) => r.pos === 1).map((r) => r.player.key)),
  };
  for (let i = 0; i < FACTS.length; i++) {
    const fact = FACTS[(Math.max(1, rodada) - 1 + i) % FACTS.length];
    const pick = fact.run(ctx);
    if (!pick || !pick.keys.length) continue;
    const nomes = joinNames(pick.keys.map((k) => h.game.players.get(k)?.nome ?? '?'));
    return `📊 *${fact.titulo}* (${fact.descricao}): *${nomes}*, ${pick.valor}`;
  }
  return null;
}
