// Rotas do webhook da Meta: verificação (GET) e recebimento de mensagens (POST).
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { env } from './config';
import { logger } from './logger';
import { nowIso, localDate, addDays, logicalDate, localHour } from './time';
import {
  loadPeople, loadTasks, loadMessages, loadAutoTasks, loadDesignated, saveTasks, appendMessage, appendTask, deleteTaskById, saveDesignated,
  deleteRows, TAB,
  savePerson, loadGMPhrases, appendLetter, loadLetters, saveLetters, loadSwaps, appendSwap, saveSwaps
} from './sheets';
import { parseSwapRequest, resolveSwapDate, findSwapTarget, hasOpenSwapFor, openSwapsFor, openSwapsFrom, pickSwapAnswerTarget, swapDesignated, isSwapStale } from './swaps';
import { resolveRecipient, unreadDelivered, deliveryDayLabel, LETTER_MAX_CHARS } from './letters';
import type { DeliveryClock } from './letters';
import { parseMessage, normalizeText } from './parser';
import {
  findPersonByPhone, getPendingTasksForToday,
  markDone, markSkippedForToday, dedupeByRow,
  brPhoneKey, findPersonByIdOrName, linkedPendingTasks, staleRecurringTasks, isPausedByVacation
} from './tasks';
import { formatStatusText, formatHelpText, formatTaskListMultiline, buildOutboundRow, buildInboundRow, formatAdminReport, formatAdminScore, formatAnalyticsHouse, formatAnalyticsPerson, formatAdminList, formatAdminAdded, formatAdminRemovedTask, formatAdminRemovedGroup, formatWeekText, adminErrorMessage,
  formatLetterSent, formatLetterUsage, formatLetterConfirm, formatLetterAmbiguous, formatLetterNotFound, formatLetterTooLong, formatLettersReply,
  within24h, formatSwapUsage, formatSwapBadDay, formatSwapTaskNotFound, formatSwapTaskAmbiguous, formatSwapRecipientNotFound, formatSwapTargetOnVacation,
  formatSwapTargetOutsideWindow, formatSwapDuplicate, formatSwapSaveFailed, formatSwapRequestToTarget, formatSwapSendFailed, formatSwapRequestSent,
  formatSwapInvalidNumber, formatSwapChoose, formatSwapInProgress, formatSwapStale, formatSwapSelfUnavailable, formatSwapAcceptedToTarget, formatSwapAcceptedToRequester,
  formatSwapDeclinedToTarget, formatSwapDeclinedToRequester, formatSwapNothingToCancel, formatSwapCancelledToTarget, formatSwapCancelledToRequester,
  formatSwapRecipientFuzzy, formatSwapDateAmbiguous, formatSwapOpenReminder
 } from './messaging';
import { sendText, sendTemplate } from './whatsapp';
import { buildCombinedList, buildWeekCalendar, findTaskByDescription, resolveTargets, taskToGeneric } from './generictask';
import { runDayGeneration } from './scheduler';
import { isSuperAdmin, superMarkSummary } from './superadmin';
import { getPendingAutoForToday, missedInWindow, lateInWindow, statusAfterDone, vacationPendingToDelete } from './autotask';
import type { Person, Task, MessageRow, IncomingMessage, ResolveResult, Intent, AutoTask, Designated, GenericTask, Letter, AdminAdd, AdminRemove, AdminList, AdminReport, AdminScore, AdminAnalytics, LlmContext, Swap } from './types'
import { parseAdminCommand, tokenizeAdmin } from './adminparser';
import { computeScores, DEFAULT_SCORE_PARAMS } from './score';
import { computeAnalytics } from './analytics';
import { fitModel, predictProbs } from './model';
import { computeWeekForecast } from './weekforecast';
import { computeWeekly } from './weekly';
import { askLlm } from './llm';
import { loadXs, appendXs, saveXs } from './sheets';
import { parseXCommand, activeXs, oldestActive, countByPerson, reachedThreshold } from './xlist';
import {
  formatXParseError, formatXAdminOnly, formatXTargetNotFound, formatXTargetAmbiguous, formatXSaveFailed, formatXList, formatXTable,
  formatXAdded, formatXReceived, formatXThreshold, formatXRemovedAdmin, formatXRemoveNone, formatXForgivenSelf, formatXForgivenNone, formatXForgivenNotice,
  formatPendingExpired,
} from './messaging';
import type { XEntry } from './types';
import { clearPending, getExpiredPending, getPending, setPending } from './pending';
import { withoutSapeAwards } from './sapeawards';

export const webhookRouter = Router();

const swapLocks = new Set<string>();
let xBusy = false;

// GET /webhook — verificação da Meta
webhookRouter.get('/webhook', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === env.META_VERIFY_TOKEN) {
    logger.info('Webhook verificado pela Meta com sucesso.');
    return res.status(200).send(String(challenge ?? ''));
  }
  logger.warn('Falha na verificação do webhook (token incorreto).');
  return res.sendStatus(403);
});

// POST /webhook — recebimento de mensagens
webhookRouter.post('/webhook', (req: Request, res: Response) => {
  if (!verifySignature(req)) {
    logger.warn('Assinatura do webhook inválida.');
    return res.sendStatus(401);
  }
  // Responde 200 imediatamente; processa em segundo plano (a Meta exige resposta rápida).
  res.sendStatus(200);
  processWebhookBody(req.body).catch((err) =>
    logger.error('Erro ao processar webhook', { error: (err as Error).message }),
  );
});

function verifySignature(req: Request): boolean {
  if (!env.META_APP_SECRET) {
    logger.error('META_APP_SECRET não configurado; rejeitando webhook.');
    return false;
  }
  const signature = req.header('x-hub-signature-256');
  const raw = (req as any).rawBody as Buffer | undefined;
  if (!signature || !raw) return false;
  const expected =
    'sha256=' + crypto.createHmac('sha256', env.META_APP_SECRET).update(raw).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

function extractMessages(body: any): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const names = new Map<string, string>();
      for (const c of change?.value?.contacts ?? []) {
        if (c?.wa_id && c?.profile?.name) names.set(c.wa_id, c.profile.name);
      }
      for (const m of change?.value?.messages ?? []) {
        out.push({ from: m.from, id: m.id, type: m.type, text: m.text, profileName: names.get(m.from) });
      }
    }
  }
  return out;
}

async function processWebhookBody(body: any): Promise<void> {
  const incoming = await withoutSapeAwards(extractMessages(body));
  if (incoming.length === 0) return; // pode ser evento de status (entregue/lido)

  let people: Person[];
  let tasks: Task[];
  let messages: MessageRow[];
  let autoTask: AutoTask[];
  let designated: Designated[];
  try {
    [people, tasks, messages, autoTask, designated] = await Promise.all([loadPeople(), loadTasks(), loadMessages(), loadAutoTasks(), loadDesignated()]);
  } catch (err) {
    logger.error('Falha ao carregar planilha no webhook', { error: (err as Error).message });
    return;
  }

  const seenIds = new Set(messages.map((m) => m.message_id).filter(Boolean));
  for (const msg of incoming) {
    try {
      await handleOneMessage(msg, people, tasks, autoTask, designated, seenIds, messages);
    } catch (err) {
      logger.error('Erro ao tratar mensagem recebida', { error: (err as Error).message });
    }
  }
}

async function safeAppend(row: MessageRow): Promise<void> {
  try {
    await appendMessage(row);
  } catch (err) {
    logger.error('Falha ao registrar mensagem na planilha', { error: (err as Error).message });
  }
}

function invalidHint(r: ResolveResult): string {
  if (r.invalidNumbers.length > 0) {
    return `Os números ou a descrição ${r.invalidNumbers.join(', ')} não existem na lista de hoje.`;
  }
  return '';
}

function buildDoneReply(
    r: ResolveResult, 
    remaining: GenericTask[]
  ): string {
  const doneDesc = r.targets.map((t) => `“${t.descricao}”`).join(', ');
  const parts: string[] = [];
  if (r.markedAll) {
    parts.push(
      `Você enviou apenas "feito" e havia mais de uma tarefa pendente. Marquei TODAS como concluídas: ${doneDesc}.`,
    );
  } else {
    parts.push(`Perfeito! Marquei como concluída: ${doneDesc}.`);
  }
  if (r.invalidNumbers.length > 0) {
    parts.push(`Obs.: os números ${r.invalidNumbers.join(', ')} não existem na lista de hoje.`);
  }
  if (r.targets.some((t) => t.kind === 'auto' && t.status === 'missed')) {
    parts.push('Obs.: tarefa de ontem marcada com atraso. Ela conta como meio ponto.');
  }
  parts.push(
    remaining.length
      ? `Ainda faltam:\n${formatTaskListMultiline(remaining)}`
      : 'É isso por hoje, tudo concluído!',
  );
  return parts.join('\n\n');
}

async function handleOneMessage(
  msg: IncomingMessage,
  people: Person[],
  tasks: Task[],
  autoTask: AutoTask[],
  designated: Designated[],
  seenIds: Set<string>,
  messages: MessageRow[]
): Promise<void> {
  if (msg.id && seenIds.has(msg.id)) {
    logger.info(`Mensagem ${msg.id} já processada, ignorando reentrega.`);
    return;
  }
  if (msg.id) seenIds.add(msg.id);

  const text = msg.type === 'text' ? (msg.text?.body ?? '') : '';
  const phone = msg.from;
  const person = findPersonByPhone(people, phone);
  const inboundRow = buildInboundRow(msg, person);
  const logicalToday = logicalDate(env.DEFAULT_TIMEZONE);

  // 3) Número não cadastrado.
  if (!person) {
    inboundRow.parsed_intent = 'unknown_number';
    await safeAppend(inboundRow);
    const reply =
      'Olá! Este número não está cadastrado para receber lembretes de tarefas. Fale com o Pituxo para ser incluído.';
    const r = await sendText(phone, reply);
    await safeAppend(buildOutboundRow(phone, '', reply, 'unknown_number', '', r));
    return;
  }

  if (msg.type !== 'text') {
    inboundRow.parsed_intent = 'nao_texto';
    await safeAppend(inboundRow);
    const reply = 'Por enquanto eu entendo apenas mensagens de texto. Envie "ajuda" para ver os comandos.';
    const r = await sendText(person.whatsapp_e164, reply);
    await safeAppend(buildOutboundRow(person.whatsapp_e164, person.person_id, reply, 'help', '', r));
    return;
  }

  const intent = parseMessage(text);
  inboundRow.parsed_intent = intent.type;

  const tz = person.timezone || env.DEFAULT_TIMEZONE;
  const today = localDate(tz);
  const pending = getPendingTasksForToday(tasks, person, today);
  const autoPending = getPendingAutoForToday(designated, person.person_id, logicalToday);
  const combined = buildCombinedList(pending, autoPending, autoTask);

  let reply = '';
  let relatedKey = '';
  let notices: GroupDoneNotice[] = [];
  const changed: Task[] = [];
  const autoChanged: Designated[] = [];
  const lettersToMark: Letter[] = [];
  let llmResponded = false;
  const ctx: LlmContext = {
    messages: messages,
    people: people,
    tasks: tasks,
    designated: designated,
    autoTask: autoTask,
    person: person,      
    today: today,
    logicalToday: logicalToday,
    superAdmin: isSuperAdmin(person.whatsapp_e164),
  };

  if (intent.type !== 'confirm' && intent.type !== 'cancel') clearPending(person.whatsapp_e164);
  switch (intent.type) {
    case 'help':
      reply = formatHelpText();
      break;

    case 'status':
      reply = formatStatusText(person.nome, combined);
      break;

    case 'done': {
      ({ reply, relatedKey, notices } = handleDone(tasks, designated, autoTask, people, intent, combined, person, today, logicalToday, changed, autoChanged, relatedKey));
      break;
    }

    case 'skip': {
      ({ reply, relatedKey } = handleSkip(tasks, designated, autoTask, intent, combined, person, today, logicalToday, changed, autoChanged, relatedKey));
      break;
    }

    case 'ferias_on': {
      reply = handleFeriasOn(person);
      if (!person.ferias) setPending(person.whatsapp_e164, { kind: 'ferias_on' });
      break;
    }
    
    case 'ferias_off': {
      reply = handleFeriasOff(person);
      if (person.ferias) setPending(person.whatsapp_e164, { kind: 'ferias_off' });
      break;
    }

    case 'letter': {
      reply = await handleLetterSend(intent, people, person);
      break;
    }

    case 'letters': {
      reply = await handleLettersRead(people, person, lettersToMark);
      break;
    }

    case 'swap_request': {
      reply = await handleSwapRequest(intent.raw, people, autoTask, designated, messages, person, logicalToday);
      break;
    }

    case 'swap_answer': {
      const out = await handleSwapAnswer(intent.answer, intent.n, people, autoTask, designated, messages, person, logicalToday);
      if (out === null) ({ llmResponded, reply } = await callLlm(text, ctx));
      else reply = out;
      break;
    }

    case 'swap_cancel': {
      reply = await handleSwapCancel(people, autoTask, messages, person);
      break;
    }

    case 'confirm': {
      const p = getPending(person.whatsapp_e164);
      if (!p) {
        const word = normalizeText(text);
        const out = SWAP_ACCEPT_WORDS.includes(word)
          ? await handleSwapAnswer('accept', undefined, people, autoTask, designated, messages, person, logicalToday)
          : await swapNudge(people, autoTask, person);
        if (out !== null) {
          reply = out;
          break;
        }
        const expired = getExpiredPending(person.whatsapp_e164);
        if (expired) {
          clearPending(person.whatsapp_e164);
          reply = formatPendingExpired(expired);
          break;
        }
        ({ llmResponded, reply } = await callLlm(text, ctx));
        break;
      }
      if (p.kind === 'ferias_on') {
        reply = await handleFeriasOnConfirm(person, designated);
        clearPending(person.whatsapp_e164);
        break;
      }
      if (p.kind === 'ferias_off') {
        reply = await handleFeriasOffConfirm(person);
        clearPending(person.whatsapp_e164);
        break;
      }
      if (p.kind === 'letter') {
        clearPending(person.whatsapp_e164);
        const dest = people.find((x) => x.person_id === p.para_person_id);
        reply = dest ? await deliverLetter(person, dest, p.texto) : formatLetterNotFound();
        break;
      }
      if (p.kind === 'super_mark') {
        if (!ctx.superAdmin) {
          clearPending(person.whatsapp_e164);
          reply = 'Não entendi. Envie "ajuda" para ver os comandos disponíveis.';
          break;
        }
        const summary = superMarkSummary(p, people, autoTask);
        if (p.stage === 1) {
          setPending(person.whatsapp_e164, { ...p, stage: 2 });
          reply = `*Confirmação final (2/2)*\n${summary}\n\nResponda "sim" de novo para aplicar ou "cancelar". Expira em 60s.`;
          break;
        }
        clearPending(person.whatsapp_e164);
        const row = designated.find((d) => d.data === p.data && d.task_id === p.task_id && d.person_id === p.person_id);
        if (!row || row.status !== p.from) {
          reply = 'A tarefa mudou desde o pedido (ou sumiu). Nada foi alterado; peça de novo.';
          break;
        }
        row.status = p.to;
        autoChanged.push(row);
        logger.info('AUDITORIA super admin: tarefa marcada.', { por: person.person_id, data: p.data, task_id: p.task_id, person_id: p.person_id, de: p.from, para: p.to });
        reply = `Feito: ${summary}.`;
        break;
      }
      if (p.kind === 'command') {
        const cmdIntent = p.intent;
        if (cmdIntent.type === 'done') {
          ({ reply, relatedKey, notices } = handleDone(tasks, designated, autoTask, people, cmdIntent, combined, person, today, logicalToday, changed, autoChanged, relatedKey));
        } else if (cmdIntent.type === 'skip') {
          ({ reply, relatedKey } = handleSkip(tasks, designated, autoTask, cmdIntent, combined, person, today, logicalToday, changed, autoChanged, relatedKey));
        }
        clearPending(person.whatsapp_e164);
        break;
      }
      ({ llmResponded, reply } = await callLlm(text, ctx));
      break;
    }

    case 'cancel': {
      const p = getPending(person.whatsapp_e164);
      if (p) {
        clearPending(person.whatsapp_e164);
        reply = 'Operação cancelada com sucesso! Precisa de mais algo?';
      } else {
        const out = normalizeText(text) === 'nao'
          ? await handleSwapAnswer('decline', undefined, people, autoTask, designated, messages, person, logicalToday)
          : await swapNudge(people, autoTask, person);
        if (out !== null) {
          reply = out;
          break;
        }
        ({ llmResponded, reply } = await callLlm(text, ctx));
      }
      break;
    }

    case 'calendar': {
      const forecast = await computeWeekForecast(designated, people, autoTask, logicalToday).catch((err) => {
        logger.error('Falha ao prever a semana.', { error: (err as Error).message });
        return null;
      });
      reply = formatWeekText(person.nome, combined, buildWeekCalendar(tasks, designated, autoTask, forecast, person, today, logicalToday));
      break;
    }

    case 'bomdia': {
      const h = localHour(tz);
      if (h < 5) {
        reply = 'Ainda não é manhã... volte a dormir e me mande um "bom dia" depois das 5h.';
      } else if (h >= 14) {
        reply = 'Já não é mais manhã por aqui! Mas fica o desejo de uma boa tarde ou noite. ';
      } else {
        try {
          const frases = await loadGMPhrases();
          reply =
            frases.length > 0
              ? frases[Math.floor(Math.random() * frases.length)]
              : `Bom dia, ${person.nome}!`;
        } catch (err) {
          logger.error('Falha ao carregar frases de bom dia', { error: (err as Error).message });
          reply = `Bom dia, ${person.nome}!`;
        }
      }
      break;
    }

    case 'admin': {
      const admins = env.ADMIN_PHONES.split(',').map((s) => brPhoneKey(s)).filter(Boolean);
      if (!admins.includes(brPhoneKey(phone))) {
        reply = 'Não entendi. Envie "ajuda" para ver os comandos disponíveis.';
        break;
      }

      const tokens = tokenizeAdmin(intent.raw);
      if ('error' in tokens) {
        reply = adminErrorMessage(tokens.error); 
        break;
      }
      const command = parseAdminCommand(tokens.tokens);
      
      if ('error' in command) {
        reply = adminErrorMessage(command.error);
        break;
      }

      switch (command.sub) {
        case 'add': {
          reply = await handleAdminAdd(command, people, tasks, today);
          break;
        }

        case 'remove': {
          reply = await handleAdminRemove(command, people, tasks);
          break;
        }

        case 'list': {
          reply = handleAdminList(command, people, tasks);
          break;
        }
        
        case 'report': {
          reply = handleAdminReport(command, people, autoTask, designated, tasks, logicalToday);
          break;
        }

        case 'score': {
          reply = handleAdminScore(command, people, designated, logicalToday);
          break;
        }

        case 'analytics': {
          reply = handleAdminAnalytics(command, people, autoTask, designated, logicalToday);
          break;
        }
      }
      break;
    }

    case 'x': {
      reply = await handleX(intent.raw, phone, people, messages, person);
      break;
    }

    default: {
      const nudge = await swapNudge(people, autoTask, person);
      if (nudge !== null) {
        reply = nudge;
        break;
      }
      ({ llmResponded, reply } = await callLlm(text, ctx));
    }
  }

  if (changed.length) {
    try {
      await saveTasks(dedupeByRow(changed));
    } catch (err) {
      logger.error('Falha ao salvar tarefas após comando', { error: (err as Error).message });
    }
  }

  if (autoChanged.length) {
    for (const d of autoChanged) {
      try { 
        await saveDesignated(d);
      } catch (err) {
        logger.error('Falha ao salvar auto tarefas após comando', { error: (err as Error).message });
      }
    }
  }

  for (const notice of notices) {
    if (!notice.person.ativo || !notice.person.opt_in) continue;
    const result = await sendTemplate(notice.person.whatsapp_e164, env.WHATSAPP_TEMPLATE_TASK_DONE_BY, [
      { type: 'text', text: notice.person.nome },
      { type: 'text', text: notice.descricao },
      { type: 'text', text: notice.doneBy },
    ]);
    const logBody = `[template:${env.WHATSAPP_TEMPLATE_TASK_DONE_BY}] nome=${notice.person.nome} tarefa=${notice.descricao} por=${notice.doneBy}`;
    await safeAppend(buildOutboundRow(notice.person.whatsapp_e164, notice.person.person_id, logBody, 'group_done_notice', '', result));
  }

  await safeAppend(inboundRow);
  const sendResult = await sendText(person.whatsapp_e164, reply);
  await safeAppend(buildOutboundRow(person.whatsapp_e164, person.person_id, reply, intent.type, llmResponded ? 'llm' : relatedKey, sendResult));

  if (sendResult.ok && lettersToMark.length > 0) {
    const stamp = nowIso();
    try {
      await saveLetters(lettersToMark.map((l) => ({ ...l, lida_em: stamp })));
    } catch (err) {
      logger.error('Falha ao marcar cartas como lidas', { error: (err as Error).message });
    }
  }
}

function letterClock(): DeliveryClock {
  return { tz: env.DEFAULT_TIMEZONE, hour: env.REMINDER_HOUR, minute: env.REMINDER_MINUTE };
}

async function deliverLetter(sender: Person, dest: Person, texto: string): Promise<string> {
  try {
    await appendLetter({
      letter_id: crypto.randomUUID(),
      de_person_id: sender.person_id,
      para_person_id: dest.person_id,
      texto,
      criada_em: nowIso(),
      lida_em: '',
    });
  } catch (err) {
    logger.error('Falha ao registrar carta', { error: (err as Error).message });
    return 'Não consegui registrar a carta agora. Tente de novo em instantes.';
  }
  const clock = letterClock();
  return formatLetterSent(dest.nome, deliveryDayLabel(new Date(), clock), clock.hour, clock.minute);
}

async function handleLetterSend(intent: Extract<Intent, { type: 'letter' }>, people: Person[], person: Person): Promise<string> {
  if (!intent.recipient || !intent.text) return formatLetterUsage();
  if (intent.text.length > LETTER_MAX_CHARS) return formatLetterTooLong(intent.text.length, LETTER_MAX_CHARS);
  const res = resolveRecipient(people, person.person_id, intent.recipient);
  switch (res.kind) {
    case 'none':
      return formatLetterNotFound();
    case 'ambiguous':
      return formatLetterAmbiguous(res.candidates.map((c) => c.nome));
    case 'fuzzy':
      setPending(person.whatsapp_e164, { kind: 'letter', para_person_id: res.person.person_id, texto: intent.text });
      return formatLetterConfirm(res.person.nome);
    case 'exact':
      return await deliverLetter(person, res.person, intent.text);
  }
}

async function handleLettersRead(people: Person[], person: Person, lettersToMark: Letter[]): Promise<string> {
  let letters: Letter[];
  try {
    letters = await loadLetters();
  } catch (err) {
    logger.error('Falha ao carregar cartas', { error: (err as Error).message });
    return 'Não consegui abrir suas cartas agora. Tente de novo em instantes.';
  }
  const unread = unreadDelivered(letters, person.person_id, new Date(), letterClock());
  const { text, shown } = formatLettersReply(unread, people, person.timezone || env.DEFAULT_TIMEZONE);
  lettersToMark.push(...shown);
  return text;
}

function swapDescricao(autoTask: AutoTask[], taskId: string): string {
  return autoTask.find((a) => a.task_id === taskId)?.descricao || taskId;
}

const SWAP_ACCEPT_WORDS = ['sim', 's', 'confirmar', 'confirma'];

async function swapNudge(people: Person[], autoTask: AutoTask[], person: Person): Promise<string | null> {
  let swaps: Swap[];
  try {
    swaps = await loadSwaps();
  } catch (err) {
    logger.error('Falha ao carregar pedidos de troca', { error: (err as Error).message });
    return null;
  }
  const items = openSwapsFor(swaps, person.person_id, new Date()).map((s) => ({
    deNome: people.find((p) => p.person_id === s.de_person_id)?.nome ?? 'alguém',
    descricao: swapDescricao(autoTask, s.task_id),
    data: s.data,
  }));
  if (items.length === 0) return null;
  if (items.length === 1) return formatSwapOpenReminder(items[0].deNome, items[0].descricao, items[0].data);
  return formatSwapChoose(items);
}

async function notifyPerson(target: Person, text: string, tag: string, messages: MessageRow[]): Promise<boolean> {
  if (!within24h(messages, target.person_id)) {
    logger.warn(`Notificação '${tag}' não enviada a ${target.person_id}: fora da janela de 24h.`);
    return false;
  }
  const result = await sendText(target.whatsapp_e164, text);
  await safeAppend(buildOutboundRow(target.whatsapp_e164, target.person_id, text, tag, '', result));
  return result.ok;
}

async function handleSwapRequest(
  raw: string,
  people: Person[],
  autoTask: AutoTask[],
  designated: Designated[],
  messages: MessageRow[],
  person: Person,
  logicalToday: string,
): Promise<string> {
  const parsed = parseSwapRequest(raw);
  if (!parsed) return formatSwapUsage();
  const { taskQuery, dayToken, personQuery } = parsed;

  let date: string | null = null;
  if (dayToken) {
    date = resolveSwapDate(dayToken, logicalToday);
    if (!date) return formatSwapBadDay(dayToken);
  }

  const res = resolveRecipient(people, person.person_id, personQuery);
  if (res.kind === 'none') return formatSwapRecipientNotFound();
  if (res.kind === 'ambiguous') return formatLetterAmbiguous(res.candidates.map((c) => c.nome));
  if (res.kind === 'fuzzy') {
    const command = `trocar ${taskQuery}${dayToken ? ` ${dayToken}` : ''} ${res.person.nome}`;
    return formatSwapRecipientFuzzy(res.person.nome, command);
  }
  const dest = res.person;

  const target = findSwapTarget(designated, autoTask, person.person_id, taskQuery, date, logicalToday);
  if (target.kind === 'none') return formatSwapTaskNotFound(taskQuery, date);
  if (target.kind === 'ambiguous') {
    return formatSwapTaskAmbiguous(target.options.map((o) => ({ descricao: o.descricao, data: o.designated.data })), dest.nome);
  }
  if (target.kind === 'dates') {
    return formatSwapDateAmbiguous(target.descricao, target.options.map((o) => o.data), dest.nome);
  }

  if (dest.ferias) return formatSwapTargetOnVacation(dest.nome);
  if (!within24h(messages, dest.person_id)) return formatSwapTargetOutsideWindow(dest.nome);

  const { data, task_id } = target.designated;
  const descricao = target.descricao || swapDescricao(autoTask, task_id);

  try {
    const swaps = await loadSwaps();
    if (hasOpenSwapFor(swaps, { data, task_id }, new Date())) return formatSwapDuplicate();
  } catch (err) {
    logger.error('Falha ao carregar pedidos de troca', { error: (err as Error).message });
    return formatSwapSaveFailed();
  }

  const swapId = crypto.randomUUID();
  try {
    await appendSwap({
      swap_id: swapId,
      data,
      task_id,
      de_person_id: person.person_id,
      para_person_id: dest.person_id,
      status: 'pending',
      criada_em: nowIso(),
      resolvida_em: '',
    });
  } catch (err) {
    logger.error('Falha ao registrar pedido de troca', { error: (err as Error).message });
    return formatSwapSaveFailed();
  }

  const sent = await notifyPerson(dest, formatSwapRequestToTarget(person.nome, descricao, data), 'swap_request', messages);
  if (!sent) {
    try {
      const swaps = await loadSwaps();
      const s: Swap | undefined = swaps.find((x) => x.swap_id === swapId);
      if (s) {
        s.status = 'failed';
        s.resolvida_em = nowIso();
        await saveSwaps([s]);
      }
    } catch (err) {
      logger.error('Falha ao marcar pedido de troca como falho', { error: (err as Error).message });
    }
    return formatSwapSendFailed(dest.nome);
  }
  return formatSwapRequestSent(dest.nome, descricao, data);
}

async function handleSwapAnswer(
  answer: 'accept' | 'decline',
  n: number | undefined,
  people: Person[],
  autoTask: AutoTask[],
  designated: Designated[],
  messages: MessageRow[],
  person: Person,
  logicalToday: string,
): Promise<string | null> {
  let swaps: Swap[];
  try {
    swaps = await loadSwaps();
  } catch (err) {
    logger.error('Falha ao carregar pedidos de troca', { error: (err as Error).message });
    return null;
  }
  const open = openSwapsFor(swaps, person.person_id, new Date());
  const pick = pickSwapAnswerTarget(open, n);
  if (pick.kind === 'none') return null;
  if (pick.kind === 'invalid') return formatSwapInvalidNumber();
  if (pick.kind === 'choose') {
    return formatSwapChoose(pick.list.map((s) => ({
      deNome: people.find((p) => p.person_id === s.de_person_id)?.nome ?? 'alguém',
      descricao: swapDescricao(autoTask, s.task_id),
      data: s.data,
    })));
  }

  const swapId = pick.swap.swap_id;
  if (swapLocks.has(swapId)) return formatSwapInProgress();
  swapLocks.add(swapId);
  try {
    let swap: Swap | undefined;
    try {
      swap = (await loadSwaps()).find((s) => s.swap_id === swapId);
    } catch (err) {
      logger.error('Falha ao recarregar pedido de troca', { error: (err as Error).message });
      return formatSwapSaveFailed();
    }
    if (!swap || swap.status !== 'pending' || openSwapsFor([swap], person.person_id, new Date()).length === 0) return formatSwapStale();

    const descricao = swapDescricao(autoTask, swap.task_id);
    const requester = people.find((p) => p.person_id === swap.de_person_id);

    if (answer === 'accept') {
      const d = swapDesignated(designated, swap);
      if (isSwapStale(d, swap, logicalToday)) {
        swap.status = 'cancelled';
        swap.resolvida_em = nowIso();
        try {
          await saveSwaps([swap]);
        } catch (err) {
          logger.error('Falha ao cancelar pedido de troca obsoleto', { error: (err as Error).message });
        }
        return formatSwapStale();
      }
      if (person.ferias || !person.ativo || !person.opt_in) return formatSwapSelfUnavailable();

      d!.person_id = person.person_id;
      try {
        await saveDesignated(d!);
      } catch (err) {
        d!.person_id = swap.de_person_id;
        logger.error('Falha ao salvar troca na tarefa', { error: (err as Error).message });
        return formatSwapSaveFailed();
      }

      swap.status = 'accepted';
      swap.resolvida_em = nowIso();
      try {
        await saveSwaps([swap]);
      } catch (err) {
        logger.error('Falha ao marcar pedido de troca como aceito', { error: (err as Error).message });
      }
      if (requester) {
        await notifyPerson(requester, formatSwapAcceptedToRequester(person.nome, descricao, swap.data), 'swap_accepted', messages);
      }
      return formatSwapAcceptedToTarget(requester?.nome ?? 'quem pediu', descricao, swap.data);
    }

    swap.status = 'declined';
    swap.resolvida_em = nowIso();
    try {
      await saveSwaps([swap]);
    } catch (err) {
      logger.error('Falha ao marcar pedido de troca como recusado', { error: (err as Error).message });
    }
    if (requester) {
      await notifyPerson(requester, formatSwapDeclinedToRequester(person.nome, descricao, swap.data), 'swap_declined', messages);
    }
    return formatSwapDeclinedToTarget();
  } finally {
    swapLocks.delete(swapId);
  }
}

async function handleSwapCancel(people: Person[], autoTask: AutoTask[], messages: MessageRow[], person: Person): Promise<string> {
  let open: Swap[];
  try {
    open = openSwapsFrom(await loadSwaps(), person.person_id, new Date());
  } catch (err) {
    logger.error('Falha ao carregar pedidos de troca', { error: (err as Error).message });
    return formatSwapSaveFailed();
  }
  if (open.length === 0) return formatSwapNothingToCancel();

  const stamp = nowIso();
  for (const s of open) {
    s.status = 'cancelled';
    s.resolvida_em = stamp;
  }
  try {
    await saveSwaps(open);
  } catch (err) {
    logger.error('Falha ao cancelar pedidos de troca', { error: (err as Error).message });
    return formatSwapSaveFailed();
  }

  for (const s of open) {
    const dest = people.find((p) => p.person_id === s.para_person_id);
    if (!dest) continue;
    try {
      await notifyPerson(dest, formatSwapCancelledToTarget(person.nome, swapDescricao(autoTask, s.task_id), s.data), 'swap_cancelled', messages);
    } catch (err) {
      logger.error('Falha ao avisar cancelamento de troca', { error: (err as Error).message });
    }
  }
  return formatSwapCancelledToRequester(open.length);
}

async function broadcastX(people: Person[], messages: MessageRow[], text: string, tag: string, exceptId: string): Promise<void> {
  for (const p of people) {
    if (p.person_id === exceptId || !p.ativo || !p.opt_in) continue;
    try {
      await notifyPerson(p, text, tag, messages);
    } catch (err) {
      logger.error(`Falha ao avisar ${p.person_id} sobre o X`, { error: (err as Error).message });
    }
  }
}

async function handleX(raw: string, phone: string, people: Person[], messages: MessageRow[], person: Person): Promise<string> {
  const cmd = parseXCommand(raw);
  if ('error' in cmd) return formatXParseError(cmd.error);

  const isWrite = cmd.sub === 'perdao' || cmd.sub === 'add' || cmd.sub === 'remove';
  if (cmd.sub === 'add' || cmd.sub === 'remove') {
    const admins = env.ADMIN_PHONES.split(',').map((s) => brPhoneKey(s)).filter(Boolean);
    if (!admins.includes(brPhoneKey(phone))) return formatXAdminOnly();
  }

  if (isWrite) {
    if (xBusy) return formatXSaveFailed();
    xBusy = true;
  }
  try {
    let xs: XEntry[];
    try {
      xs = await loadXs();
    } catch (err) {
      logger.error('Falha ao carregar a tabela do X', { error: (err as Error).message });
      return formatXSaveFailed();
    }

    if (cmd.sub === 'lista') {
      return formatXList(activeXs(xs, person.person_id), person.timezone || env.DEFAULT_TIMEZONE);
    }
    if (cmd.sub === 'tabela') {
      return formatXTable(countByPerson(xs, people).map((r) => ({ nome: r.person.nome, count: r.count })));
    }

    if (cmd.sub === 'perdao') {
      const [oldest] = oldestActive(xs, person.person_id, 1);
      if (!oldest) return formatXForgivenNone();
      oldest.removida_em = nowIso();
      oldest.motivo_remocao = cmd.motivo;
      try {
        await saveXs([oldest]);
      } catch (err) {
        logger.error('Falha ao remover o X', { error: (err as Error).message });
        return formatXSaveFailed();
      }
      const total = activeXs(xs, person.person_id).length;
      await broadcastX(people, messages, formatXForgivenNotice(person.nome, cmd.motivo, total), 'x_forgiven', person.person_id);
      return formatXForgivenSelf(cmd.motivo, total);
    }

    const { match: target, ambiguous } = findPersonByIdOrName(people, cmd.pessoa);
    if (ambiguous.length > 0) return formatXTargetAmbiguous(cmd.pessoa);
    if (!target) return formatXTargetNotFound(cmd.pessoa);
    const before = activeXs(xs, target.person_id).length;

    if (cmd.sub === 'add') {
      const stamp = nowIso();
      const entries = Array.from({ length: cmd.n }, () => ({
        x_id: crypto.randomUUID(),
        person_id: target.person_id,
        causa: cmd.causa,
        criada_em: stamp,
        aplicado_por: person.person_id,
        removida_em: '',
        motivo_remocao: '',
      }));
      try {
        await appendXs(entries);
      } catch (err) {
        logger.error('Falha ao registrar o X', { error: (err as Error).message });
        return formatXSaveFailed();
      }
      const after = before + cmd.n;
      await notifyPerson(target, formatXReceived(cmd.n, cmd.causa, after), 'x_received', messages);
      if (reachedThreshold(after)) {
        await broadcastX(people, messages, formatXThreshold(target.nome, after), 'x_threshold', '');
      }
      return formatXAdded(target.nome, cmd.n, cmd.causa, after);
    }

    const removed = oldestActive(xs, target.person_id, cmd.n);
    if (removed.length === 0) return formatXRemoveNone(target.nome);
    const stamp = nowIso();
    for (const x of removed) {
      x.removida_em = stamp;
      x.motivo_remocao = `removido por ${person.nome}`;
    }
    try {
      await saveXs(removed);
    } catch (err) {
      logger.error('Falha ao remover o X', { error: (err as Error).message });
      return formatXSaveFailed();
    }
    return formatXRemovedAdmin(target.nome, removed.length, before - removed.length);
  } finally {
    if (isWrite) xBusy = false;
  }
}

async function handleAdminAdd(
  command: AdminAdd,
  people: Person[],
  tasks: Task[],
  today: string,
): Promise<string> {
  const targets = [...new Set(command.pessoas)];
  const per = command.periodicidade
  const descricao = command.descricao;
  const notResolved: string[] = [];
  const targetPerson: Person[] = [];

  for (const pessoa of targets) {
    const { match: pMatch, ambiguous: pAmbiguous } = findPersonByIdOrName(people, pessoa);

    if (pAmbiguous.length > 0 || !pMatch) {
      notResolved.push(pessoa);
      continue;
    }
    targetPerson.push(pMatch);
  }

  if (notResolved.length > 0) return [
    `Não foi possível realizar a operação. Os nomes`,
    notResolved.join(', '),
    'estão ambíguos ou não foram encontrados. Tente os escrever novamente.'
  ].join(' ');

  let maxNum = tasks.reduce((m, t) => {
    const mm = /^t(\d+)$/.exec(t.task_id);
    return mm ? Math.max(m, parseInt(mm[1], 10)) : m;
  }, 0);

  const criadas: { id: string; nome: string }[] = [];
  const alvos = [...new Map(targetPerson.map((p) => [p.person_id, p])).values()];
  try {
    for (const person of alvos) {
      maxNum++
      const newId = 't' + String(maxNum).padStart(3, '0');
      const newTask: Task = {
        __row: 0, 
        task_id: newId, 
        person_id: person.person_id, 
        descricao,
        data: command.data || today,    
        status: 'pending', 
        periodicidade: per,
        cobrar: true, 
        last_reminder_at: '', 
        completed_at: '', skip_until: '', 
        observacoes: '', 
        grupo: command.grupo,
        pendente_desde: '',
      };
      await appendTask(newTask);
      criadas.push({ id: newId, nome: person.nome });
    }
  } catch {
    return `Falha ao criar tarefas. Criadas até falhar: ${criadas.map((c) => `${c.id} -> ${c.nome}`).join(', ') || 'nenhuma'}. Veja os logs.`;
  }
  return formatAdminAdded(descricao, per, command.grupo, criadas);
}

async function handleAdminRemove(
  command: AdminRemove,
  people: Person[],
  tasks: Task[],
): Promise<string>{
  const targetNameOrId = command.target;
  const ref = command.descricao;

  if (command.targetKind === 'person') {
    const { match: pMatch, ambiguous: pAmbiguous } = findPersonByIdOrName(people, targetNameOrId);
    if (pAmbiguous.length > 0) {
      return `O nome "${targetNameOrId}" está ambiguo. Tente escrever mais precisamente ou digitar o pId do usuário.`;
    }
    if (!pMatch) {
      return `person_id ou person_name "${targetNameOrId}" não foi encontrado.`;
    }
    const targetId = pMatch.person_id;
    const targetName = pMatch.nome;
    const personTasks = tasks.filter((t) => t.person_id === targetId);
    if (personTasks.length === 0) {
      return `Nenhuma tarefa encontrada para ${targetName}.`;
    }
    const personGeneric = personTasks.map(taskToGeneric);
    let target = personTasks.find((t) => t.task_id === ref);
    if (!target) {
      const { match, ambiguous } = findTaskByDescription(personGeneric, ref);
      if (ambiguous.length > 0) {
        return [
          'Mais de uma tarefa parecida:', '',
          formatTaskListMultiline(ambiguous), '',
          'Remova pelo task_id para evitar ambiguidade.',
        ].join('\n');
      }
      if (match) {
        target = personTasks.find((t) => t.task_id === match.task_id);
      }
    }
    if (!target) {
      return `Não encontrei a tarefa "${ref}" para ${targetNameOrId}.`;
    }
    try {
    await deleteTaskById(target.task_id);
    return formatAdminRemovedTask(target.task_id, target.descricao, targetName);
    } catch {
    return 'Falha ao remover a tarefa. Veja os logs.';
    }
  }
  const groupTasks = tasks.filter((t) => t.grupo === targetNameOrId);
  if (groupTasks.length === 0) {
    return `Nenhuma tarefa encontrada no grupo "${targetNameOrId}".`;
  }
  const q = normalizeText(ref);
  const toRemove = groupTasks.filter((t) => t.task_id === ref || normalizeText(t.descricao) === q);
  if (toRemove.length === 0) {
    return `Não encontrei a tarefa "${ref}" no grupo "${targetNameOrId}".`;
  }
  try {
    for (const t of toRemove) await deleteTaskById(t.task_id);
    return formatAdminRemovedGroup(toRemove.length, targetNameOrId, toRemove[0].descricao);
  } catch {
    return 'Falha ao remover as tarefas do grupo. Veja os logs.';
  }
}

function handleAdminList(
  command: AdminList,
  people: Person[],
  tasks: Task[],
): string{
  const aberta = (t: Task) => t.status !== 'done';

  let sel: Task[];
  let emptyMsg: string;
  let scope: string | null = null;

  if (command.grupo) {
    sel = tasks.filter((t) => t.grupo === command.grupo);
    scope = `grupo ${command.grupo}`;
    emptyMsg = `Nenhuma tarefa em aberto no grupo "${command.grupo}".`;
  } else if (command.pessoa) {
    const { match, ambiguous } = findPersonByIdOrName(people, command.pessoa);
    if (ambiguous.length > 0) return 'Nome ambíguo. Tente digitar mais precisamente ou o pId.';
    if (!match) return `person_id ou person_name "${command.pessoa}" não encontrado.`;
    sel = tasks.filter((t) => t.person_id === match.person_id);
    scope = match.nome;
    emptyMsg = `Nenhuma tarefa em aberto para ${match.nome}.`;
  } else {
    sel = tasks;
    emptyMsg = 'Nenhuma tarefa em aberto.';
  }

  return formatAdminList(sel.filter(aberta), people, scope, emptyMsg);
}

interface GroupDoneNotice {
  person: Person;
  descricao: string;
  doneBy: string;
}

function handleDone(
  tasks: Task[],
  designated: Designated[],
  autoTasks: AutoTask[],
  people: Person[],
  intent: Extract<Intent, {type: 'done' | 'skip'}>,
  pending: GenericTask[],
  person: Person,
  today: string,
  logicalToday: string,
  changed: Task[],
  autoChanged: Designated[],
  relatedKey: string,
): { reply: string, relatedKey: string, notices: GroupDoneNotice[] } {
  const notices: GroupDoneNotice[] = [];
  const r = resolveTargets(intent, pending);
  if (r.emptyList) {
  return { reply: `Você não tem tarefas pendentes hoje, ${person.nome}.`, relatedKey, notices };
  }
  if (r.ambiguous.length > 0) {
    return {reply: [
      'Encontrei mais de uma tarefa parecida. Qual delas?',
      '',
      formatTaskListMultiline(r.ambiguous),
      '',
      'Responda com o número (ex.: "feito 1").',
    ].join('\n'), relatedKey, notices};
  }
  if (r.targets.length === 0) {
    return { reply: `Não encontrei essa tarefa. ${invalidHint(r)} Envie "status" para ver a lista ou "ajuda".`.trim(), relatedKey, notices };
  }
  const stamp = nowIso();
  for (const g of r.targets) {
    if (g.kind === 'normal') {
      const t = tasks.find((x) => x.__row === g.__row);
      if (t) {
        markDone(t, stamp);
        changed.push(t);
        for (const linked of linkedPendingTasks(tasks, t)) {
          markDone(linked, stamp);
          changed.push(linked);
          const owner = people.find((p) => p.person_id === linked.person_id);
          if (owner && !isPausedByVacation(linked, owner)) notices.push({ person: owner, descricao: linked.descricao, doneBy: person.nome });
        }
      }
    } else {
        const d = designated.find((x) => x.__row === g.__row);
        if (d) {
          d.status = statusAfterDone(d);
          autoChanged.push(d);
        }
      }
    }
  relatedKey = r.targets.map((g) => g.task_id).join(',');
  const remaining = getPendingTasksForToday(tasks, person, today);
  const autoRemaining = getPendingAutoForToday(designated, person.person_id, logicalToday);
  const combined = buildCombinedList(remaining, autoRemaining, autoTasks);
  return { reply: buildDoneReply(r, combined), relatedKey, notices };
}

function handleSkip(
  tasks: Task[],
  designated: Designated[],
  autoTasks: AutoTask[],
  intent: Extract<Intent, {type: 'done' | 'skip'}>,
  pending: GenericTask[],
  person: Person,
  today: string,
  logicalToday: string,
  changed: Task[],
  autoChanged: Designated[],
  relatedKey: string,
): { reply: string, relatedKey: string} {
  const r = resolveTargets(intent, pending);
  if (r.emptyList) return { reply: `Você não tem tarefas pendentes hoje, ${person.nome}.`, relatedKey };

  if (r.ambiguous.length > 0) {
    return { reply: ['Mais de uma tarefa parecida. Qual você quer pular?', '', formatTaskListMultiline(r.ambiguous), '', 'Responda com o número (ex.: "pular 1").'].join('\n'), relatedKey };
  }

  if (r.targets.length === 0) {
    return { reply: `Não encontrei essa tarefa para pular. ${invalidHint(r)} Envie "status" ou "ajuda".`.trim(), relatedKey };
  }

  const normais = r.targets.filter((g) => g.kind === 'normal');
  const ignoredAuto = r.targets.filter((g) => g.kind === 'auto');

  if (normais.length === 0) {
    return { reply: 'A tarefa escolhida não pode ser pulada por ser automática (da casa).', relatedKey };
  }

  for (const g of normais) {
    const t = tasks.find((x) => x.__row === g.__row);
    if (t) { 
      markSkippedForToday(t, today); 
      changed.push(t); 
    }
  }
  relatedKey = normais.map((g) => g.task_id).join(',');

  const remaining = getPendingTasksForToday(tasks, person, today);
  const autoRemaining = getPendingAutoForToday(designated, person.person_id, logicalToday);
  const combined = buildCombinedList(remaining, autoRemaining, autoTasks);

  const skippedDesc = normais.map((g) => `“${g.descricao}”`).join(', ');
  const parts: string[] = [`Ok, pulei por hoje: ${skippedDesc}.`];
  if (ignoredAuto.length > 0) {
    const nomes = ignoredAuto.map((g) => `“${g.descricao}”`).join(', ');
    parts.push(`Obs.: ${nomes} não pode(m) ser pulada(s) (tarefa automática).`);
  }
  parts.push(combined.length ? `Ainda faltam:\n${formatTaskListMultiline(combined)}` : 'Nada mais pendente por hoje.');

  return { reply: parts.join('\n\n'), relatedKey };
}

function handleFeriasOn(
  person: Person
): string {
  if (person.ferias) return `Você já está de férias. Para sair de férias digite "voltar ferias".`;
  return 'Para confirmar a entrada de férias, digite "confirmar" em até 1 minuto. Essa ação tem consequências diretas na distribuição das tarefas automáticas e não deve ser confirmada se não for intencional. Caso não deseje entrar de férias, digite "cancelar".';
}

function handleFeriasOff(
  person: Person
): string {
  if (!person.ferias) return `Você não está de férias. Para entrar de férias digite "ferias".`;
  return 'Para confirmar o término de suas férias, digite "confirmar" em até 1 minuto. Ao confirmar você voltará a receber tarefas automaticamente. Caso não deseje voltar de férias, digite "cancelar".';
}

async function handleFeriasOnConfirm(
  person: Person,
  designated: Designated[],
): Promise<string> {
    const logicalToday = logicalDate(env.DEFAULT_TIMEZONE);
    const pendingToDelete = vacationPendingToDelete(designated, person.person_id, logicalToday);
    const rowsToDelete: number[] = [];
    for (const p of pendingToDelete) {
      if (p.__row !== undefined) rowsToDelete.push(p.__row);
    }

    try {
      person.ferias = true;
      await savePerson(person);
      await deleteRows(TAB.designado, rowsToDelete);
      await runDayGeneration();
    } catch (err) {
      logger.error(`Ocorreu um erro ao ${person.person_id} tentar entrar de férias.`, {error : (err as Error).message});
      return 'Ocorreu um erro ao tentar entrar de férias. Digite "ferias" e depois "confirmar" novamente. Caso um erro ocorra novamente, fale com o Pituxo para ajuda.';
    }
  return 'Você está oficialmente de férias! Vai aproveitar a vida e não esqueça de voltar de férias quando voltar à Sapecasa. Suas tarefas diárias e semanais ficam pausadas; só as tarefas únicas continuam sendo cobradas. Caso você tenha feito isso por engano, por favor digite "voltar ferias", depois "confirmar", e contate o Pituxo.';
}

async function handleFeriasOffConfirm(
  person: Person,
): Promise<string> {
  person.ferias = false;
  person.desde = logicalDate(env.DEFAULT_TIMEZONE);
  try {
    await savePerson(person);
  } catch (err) {
      logger.error(`Ocorreu um erro ao ${person.person_id} tentar voltar de férias.`, {error : (err as Error).message});
      return 'Ocorreu um erro ao tentar voltar de férias. Digite "voltar ferias" e depois "confirmar" novamente. Caso um erro ocorra novamente, fale com o Pituxo para ajuda.';
    }
  return 'Boas vindas de volta! A Sapecasa sentiu sua falta. Suas tarefas diárias e semanais voltam a ser cobradas. Caso você tenha feito isso por engano, por favor digite "ferias", depois "confirmar", e volte para suas férias em paz.';
}

function handleAdminReport(
  command: AdminReport,
  people: Person[], 
  autoTask: AutoTask[], 
  designated: Designated[], 
  tasks: Task[],
  logicalToday: string,
): string {
  const range = command.range ?? 7;
  const cut = addDays(logicalToday, -range);
  let missedAutoTask = missedInWindow(designated, cut);
  let lateAutoTask = lateInWindow(designated, cut);
  let stale = staleRecurringTasks(tasks, logicalToday, cut);
  let pessoaNome: string | undefined;
  let onlyPersonId: string | undefined;
  if (command.pessoa) {
    const { match, ambiguous } = findPersonByIdOrName(people, command.pessoa);
    if (ambiguous.length > 0) {
      return `O nome "${command.pessoa}" está ambiguo. Tente escrever mais precisamente ou digitar o pId do usuário.`;
    }
    if (!match) {
      return `person_id ou person_name "${command.pessoa}" não foi encontrado.`;
    }
    pessoaNome = match.nome;
    onlyPersonId = match.person_id;
    missedAutoTask = missedAutoTask.filter((a) => a.person_id === match.person_id);
    lateAutoTask = lateAutoTask.filter((a) => a.person_id === match.person_id);
    stale = stale.filter((s) => s.task.person_id === match.person_id);
  }
  const board = computeWeekly(designated, people, logicalToday, fitModel(designated, people), range, onlyPersonId);
  return formatAdminReport(missedAutoTask, lateAutoTask, stale, people, autoTask, range, pessoaNome, board);
}

function handleAdminScore(
  command: AdminScore,
  people: Person[],
  designated: Designated[],
  logicalToday: string,
): string {
  const all = computeScores(designated, people, logicalToday);
  let scores = all.filter((s) => s.ativo);
  if (command.pessoa) {
    const { match, ambiguous } = findPersonByIdOrName(people, command.pessoa);
    if (ambiguous.length > 0) {
      return `O nome "${command.pessoa}" está ambiguo. Tente escrever mais precisamente ou digitar o pId do usuário.`;
    }
    if (!match) {
      return `person_id ou person_name "${command.pessoa}" não foi encontrado.`;
    }
    scores = all.filter((s) => s.person_id === match.person_id);
  }
  const fit = fitModel(designated, people);
  const probs = predictProbs(designated, people, addDays(logicalToday, 1), fit.params);
  return formatAdminScore(scores, probs, fit, DEFAULT_SCORE_PARAMS.windowDays);
}

function handleAdminAnalytics(
  command: AdminAnalytics,
  people: Person[],
  autoTask: AutoTask[],
  designated: Designated[],
  logicalToday: string,
): string {
  const range = command.range ?? 30;
  const fit = fitModel(designated, people);
  const probs = predictProbs(designated, people, addDays(logicalToday, 1), fit.params);
  const house = computeAnalytics(designated, people, autoTask, logicalToday, range, DEFAULT_SCORE_PARAMS, probs);
  if (!command.pessoa) return formatAnalyticsHouse(house);
  const { match, ambiguous } = findPersonByIdOrName(people, command.pessoa);
  if (ambiguous.length > 0) {
    return `O nome "${command.pessoa}" está ambiguo. Tente escrever mais precisamente ou digitar o pId do usuário.`;
  }
  if (!match) {
    return `person_id ou person_name "${command.pessoa}" não foi encontrado.`;
  }
  const one = house.people.find((p) => p.person_id === match.person_id);
  return one ? formatAnalyticsPerson(one, range) : `person_id ou person_name "${command.pessoa}" não foi encontrado.`;
}

async function callLlm (
  text: string,
  ctx: LlmContext,
): Promise<{ llmResponded: boolean, reply: string }> {
  const llmReply = await askLlm(text, ctx);
  const llmResponded = llmReply !== null;
  return { llmResponded: llmResponded, reply: llmReply ?? 'Não entendi. Envie "ajuda" para ver os comandos disponíveis.' };
}