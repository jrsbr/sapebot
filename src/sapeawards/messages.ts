import { SA_LOAN, SA_MIN_BET_PCT, minBet, type SaGame, type SaPlayer, type SaRound, type SaStanding, type SaStats, type SaSheet, type SaBetCheck } from './game';
import type { LivePoll } from './live';

export const PITUXO_NOTE = '';

export const MEDALS = ['🥇', '🥈', '🥉'];

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

function debtSuffix(p: SaPlayer): string {
  return p.divida > 0 ? ` (dívida ${p.divida})` : '';
}

const HOW_TO_BET = 'Aposte mandando *nome valor* (ex.: *ana 30*) ou *nome tudo*.';

function optionList(opcoes: string[]): string[] {
  return opcoes.map((o) => `• ${o}`);
}

function q(categoria: string): string {
  return `"${categoria}"`;
}

export function joined(nome: string, saldo: number, outsider: boolean, round: SaRound | undefined): string {
  const lines = [
    `Oi, ${nome}! Aqui é o *Sapebot*, o bot da Sape, dando uma ajuda pra Sarrara no *SarraraAwards*.`,
    `Você entrou no jogo! Saldo: *${saldo}* SarraCoins.`,
  ];
  if (outsider) lines.push('Para trocar seu nome no jogo, mande *entrar SeuNome*.');
  if (round && round.status === 'aberta') lines.push(`Categoria aberta agora: *${q(round.categoria)}*. ${HOW_TO_BET}`);
  else lines.push(`Quando uma categoria abrir, ${HOW_TO_BET.charAt(0).toLowerCase()}${HOW_TO_BET.slice(1)}`);
  lines.push(`Aposta mínima: ${SA_MIN_BET_PCT}% do seu saldo, arredondado para cima.`);
  lines.push('Mande *saldo* para ver seu saldo.');
  return lines.join('\n');
}

export function renamed(nome: string): string {
  return `Pronto, seu nome no jogo agora é *${nome}*.`;
}

export function alreadyIn(p: SaPlayer): string {
  return `Você já está no jogo, ${p.nome}. Saldo: *${p.saldo}* SarraCoins.`;
}

export function notJoined(): string {
  return 'O *SarraraAwards* está rolando! Aqui é o Sapebot dando uma ajuda pra Sarrara. Mande *entrar* para participar.';
}

export function playerHelp(): string {
  return `${HOW_TO_BET}\nMande *saldo* para ver seu saldo.`;
}

export function roundOpened(round: SaRound, total: number, p: SaPlayer, acumulado: number): string {
  const lines = [`*Categoria ${round.n}/${total}: ${q(round.categoria)}*`];
  if (round.opcoes.length) {
    lines.push('Apostas abertas! Categoria livre: aposte mandando *opção valor* ou *opção tudo*. Pode escrever do seu jeito, eu acho a opção mais parecida.');
    lines.push('', '*Opções:*', ...optionList(round.opcoes), '');
  } else {
    lines.push(`Apostas abertas! ${HOW_TO_BET}`);
  }
  if (acumulado > 0) lines.push(`Pote acumulado: *${acumulado}* SarraCoins.`);
  lines.push(p.saldo > 0 ? `Seu saldo: *${p.saldo}*. Aposta mínima: *${minBet(p.saldo)}*.` : `Seu saldo: *${p.saldo}*.`);
  if (round.emprestimos.includes(p.key)) {
    lines.push(`Você estava zerado: ganhou ${SA_LOAN} SarraCoins emprestadas (dívida: ${p.divida}).`);
  }
  return lines.join('\n');
}

export function betPlaced(nome: string, valor: number, saldo: number, trocou: boolean): string {
  return `Aposta ${trocou ? 'trocada' : 'registrada'}: *${valor}* em *${nome}*. Saldo livre: ${saldo}. Pode trocar até as apostas fecharem.`;
}

export function nomineeNotFound(query: string): string {
  return `Não achei "${query}" entre os indicados. ${HOW_TO_BET}`;
}

export function optionNotFound(query: string, opcoes: string[]): string {
  return [`Não achei "${query}" entre as opções:`, ...optionList(opcoes), 'Mande *opção valor*.'].join('\n');
}

export function optionAmbiguous(names: string[], valor: string): string {
  return ['Mais de uma opção parecida. Mande de novo com o nome completo:', ...names.map((n) => `*${n} ${valor}*`)].join('\n');
}

export function nomineeAmbiguous(names: string[], valor: string): string {
  return ['Mais de um indicado parecido. Mande de novo com o nome completo:', ...names.map((n) => `*${n} ${valor}*`)].join('\n');
}

export function betError(check: Extract<SaBetCheck, { ok: false }>): string {
  switch (check.error) {
    case 'sem_rodada':
    case 'fechada':
      return betsClosed();
    case 'minimo':
      return check.disponivel < 1
        ? 'Você está sem SarraCoins nesta categoria.'
        : `A aposta mínima é *${check.minimo}* SarraCoins (${SA_MIN_BET_PCT}% do seu saldo de ${check.disponivel}).`;
    case 'saldo':
      return `Saldo insuficiente: você tem ${check.disponivel} SarraCoins para esta categoria.`;
  }
}

export function betsClosed(): string {
  return 'As apostas estão fechadas agora. Espere a próxima categoria.';
}

export function balance(p: SaPlayer, round: SaRound | undefined, betNome: string | null): string {
  const lines = [`Saldo: *${p.saldo}* SarraCoins.`];
  const bet = round ? round.bets.get(p.key) : undefined;
  if (round && bet && (round.status === 'aberta' || round.status === 'fechada')) {
    lines.push(`Aposta em *${q(round.categoria)}*: ${bet.valor} em ${betNome ?? '?'}.`);
  }
  if (p.divida > 0) lines.push(`Dívida: ${p.divida}.`);
  return lines.join('\n');
}

export function roundClosed(round: SaRound, pote: number, acumulado: number): string {
  const extra = acumulado > 0 ? ` (com ${acumulado} acumuladas)` : '';
  return `*Apostas encerradas* em ${q(round.categoria)}. Pote: *${pote}* SarraCoins${extra}.`;
}

export function revealed(
  round: SaRound,
  winnerNames: string[],
  top: { names: string[]; amount: number } | null,
  acumulado: number,
  p?: SaPlayer,
  fact?: string | null,
): string {
  const lines = [
    `*Categoria: ${q(round.categoria)}*`,
    `${winnerNames.length > 1 ? 'Vencedores' : 'Vencedor'}: *${joinNames(winnerNames)}*`,
  ];
  if (round.devolvida) lines.push(round.bets.size === 0 ? 'Ninguém apostou: acumulado devolvido.' : 'Ninguém acertou: apostas e acumulado devolvidos.');
  else if (round.bets.size === 0) lines.push(acumulado > 0 ? `Ninguém apostou. O acumulado de *${acumulado}* segue para a próxima.` : 'Ninguém apostou.');
  else if (round.acumulou > 0) lines.push(`Ninguém acertou: o pote acumula. Acumulado para a próxima: *${acumulado}*.`);
  else if (top) lines.push(`Maior ganhador: ${joinNames(top.names)} (levou ${top.amount})`);
  if (p) lines.push(`Seu saldo: *${p.saldo}*`);
  if (fact) lines.push('', fact);
  return lines.join('\n');
}

function rankingLines(rows: SaStanding[]): string[] {
  return rows.map((r) => `${r.pos}. ${r.player.nome}: ${r.total}${debtSuffix(r.player)}`);
}

function selfLine(rows: SaStanding[], p: SaPlayer | undefined): string[] {
  if (!p) return [];
  const me = rows.find((r) => r.player.key === p.key);
  return me ? ['', `Você: ${me.pos}º, ${me.total}`] : [];
}

export function leaderboard(rows: SaStanding[], p: SaPlayer | undefined): string {
  return ['*Ranking SarraraAwards*', ...rankingLines(rows), ...selfLine(rows, p)].join('\n');
}

function statsLines(stats: SaStats, nameOf: (key: string) => string): string[] {
  const lines: string[] = [];
  if (stats.vidente) lines.push(`Vidente: ${joinNames(stats.vidente.keys.map(nameOf))} (${stats.vidente.acertos} ${stats.vidente.acertos === 1 ? 'acerto' : 'acertos'})`);
  if (stats.zebra) lines.push(`Zebra: ${nameOf(stats.zebra.key)} multiplicou ${stats.zebra.mult.toFixed(1).replace('.', ',')}x em ${q(stats.zebra.categoria)}`);
  if (stats.tombo) lines.push(`Maior tombo: ${nameOf(stats.tombo.key)} perdeu ${stats.tombo.valor} em ${q(stats.tombo.categoria)}`);
  return lines.length ? ['', '*Destaques*', ...lines] : [];
}

export function final(rows: SaStanding[], stats: SaStats, p: SaPlayer | undefined, nameOf: (key: string) => string): string {
  const podium = rows.filter((r) => r.pos <= 3).map((r) => `${MEDALS[r.pos - 1]} ${r.player.nome}: ${r.total}${debtSuffix(r.player)}`);
  const rest = rankingLines(rows.filter((r) => r.pos > 3));
  const lines = ['*SarraraAwards: resultado final*', '', ...podium];
  if (rest.length) lines.push('', ...rest);
  lines.push(...statsLines(stats, nameOf), ...selfLine(rows, p));
  if (PITUXO_NOTE) lines.push('', PITUXO_NOTE);
  return lines.join('\n');
}

export function adminUsage(): string {
  return [
    '*SarraraAwards (admin)*',
    'sa start [saldo]: começa o jogo (padrão 100)',
    'sa next: abre a próxima categoria',
    'sa fechar: encerra as apostas da categoria',
    'sa reveal: revela o vencedor e paga',
    'sa leaderboard: manda o ranking a todos',
    'sa end: encerra e manda o resultado final',
    'sa status: estado do jogo e da planilha',
    'sa votar [segundos]: abre a próxima votação ao vivo (padrão 60s)',
    'sa votar fechar: encerra a votação ao vivo agora',
    'sa votar reiniciar: volta para a 1ª categoria da votação',
    'sa telao: link do telão',
  ].join('\n');
}

export function started(saldo: number): string {
  return `*SarraraAwards* começou! Saldo inicial: ${saldo}. Peça para todos mandarem *entrar* para o bot.`;
}

export function alreadyRunning(): string {
  return 'Já existe um jogo em andamento. Use *sa end* antes de começar outro.';
}

export function notRunning(): string {
  return 'Nenhum jogo em andamento. Use *sa start* para começar.';
}

export function roundPending(round: SaRound): string {
  return `A categoria ${round.n} (${q(round.categoria)}) ainda não foi revelada. Use *sa reveal* antes.`;
}

export function noOpenRound(): string {
  return 'Não há categoria com apostas abertas.';
}

export function noRoundToReveal(): string {
  return 'Não há categoria para revelar. Use *sa next* para abrir uma.';
}

export function noMoreCategories(total: number): string {
  return `Acabaram as categorias (${total}). Use *sa end* para encerrar.`;
}

export function sheetError(): string {
  return '⚠️ Não consegui ler a planilha secreta. Confira a permissão da conta de serviço e tente de novo.';
}

export function sheetRowProblem(row: number): string {
  return `⚠️ A linha ${row} da planilha secreta está incompleta (ordem, categoria ou opções da categoria livre). Peça ao organizador para corrigir.`;
}

export function sheetChanged(): string {
  return '⚠️ A categoria atual não bate mais com a planilha secreta (a ordem mudou desde o *sa next*?). Peça ao organizador para conferir.';
}

export function winnerProblem(row: number): string {
  return `⚠️ O vencedor da linha ${row} da planilha secreta está vazio ou não bate com a aba Pessoas (ou com as opções, se a categoria for livre). Peça ao organizador para corrigir e mande *sa reveal* de novo.`;
}

export function saveError(): string {
  return 'Não consegui registrar agora. Tente de novo em instantes.';
}

export function adminOpened(round: SaRound, total: number): string {
  return `Categoria ${round.n}/${total} aberta: *${q(round.categoria)}*.`;
}

export function adminClosed(round: SaRound, pote: number): string {
  return `Apostas encerradas em *${q(round.categoria)}*: ${round.bets.size} apostas, pote ${pote}.`;
}

export function adminDone(action: string, sent: number, failed: string[]): string {
  const base = `${action} Enviado a ${sent} ${sent === 1 ? 'participante' : 'participantes'}.`;
  return failed.length ? `${base}\n⚠️ Não chegou para: ${failed.join(', ')}.` : base;
}

export function status(game: SaGame, sheet: SaSheet | null): string {
  const lines = [`*SarraraAwards*: ${game.status === 'on' ? 'em andamento' : game.status === 'fim' ? 'encerrado' : 'não começou'}`];
  if (game.status !== 'off') {
    lines.push(`Participantes: ${game.players.size}`);
    const r = game.rounds[game.rounds.length - 1];
    const total = sheet ? sheet.categories.length : '?';
    if (r) {
      let pote = 0;
      for (const b of r.bets.values()) pote += b.valor;
      lines.push(`Categoria ${r.n}/${total} (${r.status}): ${r.bets.size} apostas, pote ${pote}`);
    } else {
      lines.push(`Nenhuma categoria aberta ainda (${total} na planilha)`);
    }
    let acumulado = 0;
    for (const v of game.acumulado.values()) acumulado += v;
    if (acumulado > 0) lines.push(`Acumulado: ${acumulado}`);
  }
  if (!sheet) {
    lines.push('⚠️ Planilha secreta: não consegui ler.');
    return lines.join('\n');
  }
  const livres = sheet.categories.filter((c) => c.opcoes.length).length;
  lines.push(`Planilha secreta: ${sheet.categories.length} categorias${livres ? ` (${livres} livres)` : ''}`);
  if (sheet.problems.length) lines.push(`⚠️ Linhas incompletas: ${sheet.problems.join(', ')}`);
  const bad = sheet.categories.filter((c) => c.vencedorInvalido).map((c) => c.row);
  if (bad.length) lines.push(`⚠️ Linhas com vencedor vazio ou inválido: ${bad.join(', ')}`);
  if (!sheet.problems.length && !bad.length) lines.push('Todas as linhas estão válidas.');
  return lines.join('\n');
}

export function liveOpened(poll: LivePoll, total: number, seconds: number): string {
  return [
    `*Votação ao vivo ${poll.n}/${total}: ${q(poll.categoria)}*`,
    `Mande só o nome de quem merece (ex.: *ana*). Dá para trocar até acabar o tempo: ${seconds}s.`,
  ].join('\n');
}

export function liveVoted(nome: string, trocou: boolean): string {
  return `Voto ${trocou ? 'trocado para' : 'em'} *${nome}*. Pode trocar até acabar o tempo.`;
}

export function liveClosed(): string {
  return 'Essa votação já fechou. Espere a próxima.';
}

export function liveNotFound(query: string): string {
  return `Não achei "${query}" entre os indicados. Mande só o nome.`;
}

export function liveAmbiguous(names: string[]): string {
  return ['Mais de um indicado parecido. Mande o nome completo:', ...names.map((n) => `*${n}*`)].join('\n');
}

export function liveHelp(): string {
  return 'Votação ao vivo: mande só o nome de quem merece.';
}

export function liveResult(poll: LivePoll, names: string[], votos: number): string {
  if (names.length === 0) return `*${q(poll.categoria)}*\nNinguém votou.`;
  return `*${q(poll.categoria)}*\n${names.length > 1 ? 'Empate' : 'Vencedor'}: *${joinNames(names)}* (${votos} ${votos === 1 ? 'voto' : 'votos'})`;
}

export function adminLiveOpened(poll: LivePoll, total: number, seconds: number, url: string): string {
  return `Votação ${poll.n}/${total} aberta por ${seconds}s: *${q(poll.categoria)}*.\nTelão: ${url}`;
}

export function adminTelao(url: string): string {
  return `Telão (abra no navegador, em tela cheia): ${url}`;
}

export function liveAlreadyOpen(): string {
  return 'Já há uma votação aberta. Use *sa votar fechar* para encerrar antes.';
}

export function liveNoneOpen(): string {
  return 'Não há votação aberta.';
}

export function liveExhausted(total: number): string {
  return `Acabaram as categorias da votação (${total}).`;
}

export function liveTabError(): string {
  return '⚠️ Não consegui ler a aba Votacao da planilha principal.';
}

export function liveReset(): string {
  return 'Votação ao vivo reiniciada: a próxima *sa votar* abre a 1ª categoria.';
}
