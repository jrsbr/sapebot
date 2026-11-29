export const LIVE_DEFAULT_SECONDS = 60;
export const LIVE_MIN_SECONDS = 10;
export const LIVE_MAX_SECONDS = 300;
export const LIVE_REVEAL_MS = 6000;

export interface LivePoll {
  n: number;
  categoria: string;
  startedAt: number;
  endsAt: number;
  status: 'aberta' | 'encerrada';
  votes: Map<string, string>;
  vencedores: string[];
}

export function livePoll(n: number, categoria: string, seconds: number, now: number): LivePoll {
  return { n, categoria, startedAt: now, endsAt: now + seconds * 1000, status: 'aberta', votes: new Map(), vencedores: [] };
}

export function liveSeconds(arg: string): number | null {
  if (!arg) return LIVE_DEFAULT_SECONDS;
  const n = Number(arg);
  if (!Number.isInteger(n)) return null;
  return Math.min(LIVE_MAX_SECONDS, Math.max(LIVE_MIN_SECONDS, n));
}

export type VoteResult = 'novo' | 'trocou' | 'igual' | 'fechada';

export function castVote(poll: LivePoll, voter: string, personId: string, now: number): VoteResult {
  if (poll.status !== 'aberta' || now > poll.endsAt) return 'fechada';
  const prev = poll.votes.get(voter);
  poll.votes.set(voter, personId);
  if (prev === undefined) return 'novo';
  return prev === personId ? 'igual' : 'trocou';
}

export function tally(poll: LivePoll): { personId: string; votos: number }[] {
  const counts = new Map<string, number>();
  for (const id of poll.votes.values()) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()]
    .map(([personId, votos]) => ({ personId, votos }))
    .sort((a, b) => b.votos - a.votos || (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0));
}

export function closePoll(poll: LivePoll): void {
  if (poll.status !== 'aberta') return;
  const rows = tally(poll);
  const best = rows.length ? rows[0].votos : 0;
  poll.vencedores = best > 0 ? rows.filter((r) => r.votos === best).map((r) => r.personId) : [];
  poll.status = 'encerrada';
}
