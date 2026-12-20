// Rotina diária de disparo de lembretes.
import cron from 'node-cron';
import { env } from './config';
import { logger } from './logger';
import { nowIso, localDate, logicalDate, addDays } from './time';
import {
  loadPeople, loadTasks, loadConfig, loadMessages, saveTasks, appendMessages, dumpTab,
  loadDesignated, saveDesignated, TAB, overwriteTab,
  loadAutoTasks, loadWalkSlots,
  appendDesignateds, loadLetters, deleteRows, loadGMPhrases, loadSwaps
} from './sheets';
import { lettersToPurge, unreadDelivered } from './letters';
import { swapsToPurge } from './swaps';
import type { DeliveryClock } from './letters';
import {
  getPendingTasksForToday, rolloverRecurringTasks,dedupeByRow
} from './tasks';
import { sendText, sendTemplate } from './whatsapp';
import { formatReminderText, formatNoTasksText, buildTaskListParam, formatLettersOnlyMorningText, buildOutboundRow, within24h, alreadyRemindedToday, } from './messaging';
import type { Person, Task, MessageRow, SendResult, AutoTask, Designated, Letter } from './types'
import { expiredPendingDesignated, dayAssignments, fixedWalkAssignments, getPendingAutoForToday, dropExistingSlots } from './autotask';
import { LOAD_WINDOW_DAYS } from './assign';
import { getAssignmentSelector, configFlag } from './weekforecast';
import { buildCombinedList, genericTaskKey } from './generictask';
import { loadRoutes, updateBestPrice, appendPriceLog } from './flightsheets';
import { searchFlightPrice } from './serpapi';
import { decideAlert, buildRouteLine, pickDateForToday } from './flighttracker';

export async function pruneOldMessages(hours = 48): Promise<number> {
  const matrix = await dumpTab(TAB.mensagens);
  if (matrix.length <= 1) return 0; // só cabeçalho (ou vazia)

  const header = matrix[0];
  const tsIdx = header.indexOf('timestamp');
  if (tsIdx === -1) return 0;

  const cutoff = Date.now() - hours * 60 * 60 * 1000;
  const kept = matrix.slice(1).filter((row) => {
    const t = Date.parse(row[tsIdx] ?? '');
    if (Number.isNaN(t)) return true; // sem timestamp válido: não apaga, por segurança
    return t >= cutoff;
  });

  const removed = matrix.length - 1 - kept.length;
  if (removed > 0) await overwriteTab(TAB.mensagens, [header, ...kept]);
  return removed;
}

export async function purgeOldLetters(): Promise<number> {
  const letters = await loadLetters();
  const old = lettersToPurge(letters, new Date());
  await deleteRows(TAB.cartas, old.map((l) => l.__row));
  return old.length;
}

export async function purgeOldSwaps(): Promise<number> {
  const swaps = await loadSwaps();
  const old = swapsToPurge(swaps, new Date());
  await deleteRows(TAB.trocas, old.map((s) => s.__row));
  return old.length;
}

export async function purgeOldDoneOnceTasks(days = 14): Promise<number> {
  const matrix = await dumpTab(TAB.tarefas);
  if (matrix.length <= 1) return 0;
  const header = matrix[0];
  const perIdx = header.indexOf('periodicidade');
  const stIdx = header.indexOf('status');
  const compIdx = header.indexOf('completed_at');
  if (perIdx === -1 || stIdx === -1 || compIdx === -1) return 0;

  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const kept = matrix.slice(1).filter((row) => {
    const per = String(row[perIdx] ?? '').trim().toLowerCase();
    const st = String(row[stIdx] ?? '').trim().toLowerCase();
    if (per !== 'once' || st !== 'done') return true; // só mexe em once+done
    const t = Date.parse(row[compIdx] ?? '');
    if (Number.isNaN(t)) return true; // sem data válida: não apaga, por segurança
    return t >= cutoff; // mantém se concluída há menos de `days` dias
  });

  const removed = matrix.length - 1 - kept.length;
  if (removed > 0) await overwriteTab(TAB.tarefas, [header, ...kept]);
  return removed;
}

export async function runDailyReminders(slot = 'manha'): Promise<void> {
  logger.info('Iniciando rotina diária de lembretes');

  let people: Person[];
  let tasks: Task[];
  let cfg: Record<string, string>;
  let messages: MessageRow[];
  let autoTasks: AutoTask[];
  let designated: Designated[];
  try {
    [people, tasks, cfg, messages, autoTasks, designated] = await Promise.all([
      loadPeople(), loadTasks(), loadConfig(), loadMessages(), loadAutoTasks(), loadDesignated()
    ]);
  } catch (err) {
    logger.error('Não foi possível carregar dados da planilha. Abortando rotina.', {
      error: (err as Error).message,
    });
    return;
  }

  if (!configFlag(cfg, 'daily_reminder_enabled', true)) {
    logger.info('daily_reminder_enabled=FALSE na aba Config. Nenhuma mensagem será enviada.');
    return;
  }
  const sendNoTask = configFlag(cfg, 'send_no_task_message', false);

  // 1) Virada de recorrentes (daily/weekly) para hoje, no fuso padrão.
  const todayDefault = localDate(env.DEFAULT_TIMEZONE);
  const onVacation = new Set(people.filter((p) => p.ferias).map((p) => p.person_id));
  const rolled = rolloverRecurringTasks(tasks, todayDefault, onVacation);
  if (rolled.length > 0) {
    try {
      await saveTasks(rolled);
      logger.info(`Tarefas recorrentes reiniciadas para hoje: ${rolled.length}`);
    } catch (err) {
      logger.error('Falha ao salvar virada de tarefas recorrentes', {
        error: (err as Error).message,
      });
    }
  }

  const tasksToUpdate: Task[] = [];
  const messagesToLog: MessageRow[] = [];
  let sent = 0;
  let skipped = 0;
  let errors = 0;
  const logicalToday = logicalDate(env.DEFAULT_TIMEZONE);
  const clock: DeliveryClock = { tz: env.DEFAULT_TIMEZONE, hour: env.REMINDER_HOUR, minute: env.REMINDER_MINUTE };
  const runNow = new Date();
  let letters: Letter[] = [];
  if (slot === 'manha') {
    try {
      letters = await loadLetters();
    } catch (err) {
      logger.error('Falha ao carregar cartas; lembretes seguem sem aviso de cartas', { error: (err as Error).message });
    }
  }
  let phrases: string[] | null = null;
  const pickPhrase = async (nome: string): Promise<string> => {
    if (phrases === null) {
      try {
        phrases = await loadGMPhrases();
      } catch {
        phrases = [];
      }
    }
    return phrases.length > 0 ? phrases[Math.floor(Math.random() * phrases.length)] : `Bom dia, ${nome}!`;
  };

  for (const person of people) {
    if (!person.ativo || !person.opt_in) continue;
    const tz = person.timezone || env.DEFAULT_TIMEZONE;
    const today = localDate(tz);
    const pending = getPendingTasksForToday(tasks, person, today);
    const autoPending = getPendingAutoForToday(designated, person.person_id, logicalToday);
    const combined = buildCombinedList(pending, autoPending, autoTasks);
    const hasLetters = slot === 'manha' && unreadDelivered(letters, person.person_id, runNow, clock).length > 0;

    // 4) Sem tarefas: só envia se configurado.
    if (combined.length === 0) {
      if (hasLetters) {
        const lettersKey = `${slot}:cartas`;
        if (alreadyRemindedToday(messages.concat(messagesToLog), person.person_id, today, lettersKey, tz)) {
          skipped++;
          continue;
        }
        let lettersResult: SendResult;
        let lettersBody: string;
        if (within24h(messages, person.person_id)) {
          lettersBody = formatLettersOnlyMorningText(await pickPhrase(person.nome));
          lettersResult = await sendText(person.whatsapp_e164, lettersBody);
        } else {
          const list = buildTaskListParam([], true);
          lettersBody = `[template:${env.WHATSAPP_TEMPLATE_TASKS}] nome=${person.nome} tarefas=${list}`;
          lettersResult = await sendTemplate(person.whatsapp_e164, env.WHATSAPP_TEMPLATE_TASKS, [
            { type: 'text', text: person.nome },
            { type: 'text', text: list },
          ]);
        }
        messagesToLog.push(buildOutboundRow(person.whatsapp_e164, person.person_id, lettersBody, 'reminder', lettersKey, lettersResult));
        if (lettersResult.ok) {
          sent++;
        } else {
          errors++;
          logger.warn(`Falha ao enviar aviso de cartas para ${person.person_id}`, { error: lettersResult.error });
        }
        continue;
      }
      if (!sendNoTask || slot !== 'manha') continue;
      const key = `${slot}:no-tasks`;
      if (alreadyRemindedToday(messages.concat(messagesToLog), person.person_id, today, key, tz)) {
        skipped++;
        continue;
      }
      const result = within24h(messages, person.person_id)
        ? await sendText(person.whatsapp_e164, formatNoTasksText(person.nome))
        : await sendTemplate(person.whatsapp_e164, env.WHATSAPP_TEMPLATE_NO_TASKS, [
            { type: 'text', text: person.nome },
          ]);
      messagesToLog.push(buildOutboundRow(person.whatsapp_e164,person.person_id, `[sem tarefas] ${person.nome}`, 'reminder', key, result));
      result.ok ? sent++ : errors++;
      continue;
    }

    // 5) Idempotência: mesma lista no mesmo dia não reenvia.
    const key = `${slot}:${genericTaskKey(combined)}${hasLetters ? '+cartas' : ''}`;
    if (alreadyRemindedToday(messages.concat(messagesToLog), person.person_id, today, key, tz)) {
      logger.info(`Lembrete já enviado hoje para ${person.person_id}, pulando.`);
      skipped++;
      continue;
    }

    // 3) Envia: texto livre se dentro da janela de 24h; senão, template.
    let result: SendResult;
    let bodyForLog: string;
    if (within24h(messages, person.person_id)) {
      bodyForLog = formatReminderText(person.nome, combined, hasLetters);
      result = await sendText(person.whatsapp_e164, bodyForLog);
    } else {
      const list = buildTaskListParam(combined, hasLetters);
      bodyForLog = `[template:${env.WHATSAPP_TEMPLATE_TASKS}] nome=${person.nome} tarefas=${list}`;
      result = await sendTemplate(person.whatsapp_e164, env.WHATSAPP_TEMPLATE_TASKS, [
        { type: 'text', text: person.nome },
        { type: 'text', text: list },
      ]);
    }

    messagesToLog.push(buildOutboundRow(person.whatsapp_e164,person.person_id, bodyForLog, 'reminder', key, result));

    if (result.ok) {
      sent++;
      // 7) Atualiza last_reminder_at nas tarefas cobradas.
      const stamp = nowIso();
      for (const t of pending) {
        t.last_reminder_at = stamp;
        tasksToUpdate.push(t);
      }
    } else {
      errors++;
      logger.warn(`Falha ao enviar lembrete para ${person.person_id}`, { error: result.error });
    }
  }

  // Persiste atualizações em lote.
  try {
    if (tasksToUpdate.length) await saveTasks(dedupeByRow(tasksToUpdate));
  } catch (err) {
    logger.error('Falha ao atualizar last_reminder_at', { error: (err as Error).message });
  }
  try {
    if (messagesToLog.length) await appendMessages(messagesToLog);
  } catch (err) {
    logger.error('Falha ao registrar mensagens enviadas', { error: (err as Error).message });
  }

  logger.info(`Rotina concluída. Enviados=${sent} Pulados=${skipped} Erros=${errors}`);
}

export async function runMissedDesignated(): Promise<{ succ: number, fail: number, lastError?: Error}> {
  const designated = await loadDesignated();
  const logicDay = logicalDate(env.DEFAULT_TIMEZONE);
  const newMissed = expiredPendingDesignated(designated, logicDay);
  let succ = 0;
  let fail = 0;
  let lastError: Error | undefined;
  for (const d of newMissed) {
    d.status = 'missed';
    try {
      await saveDesignated(d);
      succ ++;
    }
    catch (e){
      fail ++;
      lastError = e as Error;
    }
  }
  if (fail === 0) return { succ, fail };
  return { succ, fail, lastError };
}

let generationChain: Promise<unknown> = Promise.resolve();

function withGenerationLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = generationChain.then(fn, fn);
  generationChain = run.catch(() => undefined);
  return run;
}

async function appendNewSlots(rows: Designated[]): Promise<number> {
  if (rows.length === 0) return 0;
  const fresh = dropExistingSlots(rows, await loadDesignated());
  if (fresh.length < rows.length) {
    logger.warn(`Geração ignorou ${rows.length - fresh.length} linha(s) já existentes em Designado (data, task_id).`);
  }
  await appendDesignateds(fresh);
  return fresh.length;
}

export function runDayGeneration(): Promise<{ generated: number, partial: boolean }> {
  return withGenerationLock(generateDay);
}

async function generateDay(): Promise<{ generated: number, partial: boolean }> {
  const [ designated, people, autoTask ] = await Promise.all([
    loadDesignated(),
    loadPeople(),
    loadAutoTasks(),
  ]);
  const pool = people.filter((p) => p.ativo === true && p.opt_in === true && p.ferias === false);
  const poolTasks = autoTask.filter((a) => a.tipo !== 'fixo');
  const today = logicalDate(env.DEFAULT_TIMEZONE);
  const cut = addDays(today, -LOAD_WINDOW_DAYS);
  const selector = await getAssignmentSelector();
  const { newDesignated, partial } = dayAssignments(pool, poolTasks, designated, today, cut, selector);
  let generated = 0;

  if (newDesignated.length > 0) {
    try {
      generated = await appendNewSlots(newDesignated);
    }
    catch (err) {
      logger.error('Ocorreu um erro ao adicionar as novas tarefas automática.', { error: (err as Error).message});
    }
  }

  if (partial) {
    logger.warn(`Dia ${today} parcialmente preenchido (pulado). Preencher manualmente.`);
  }

  return { generated, partial };
}

export function runWalkGeneration(): Promise<{ generated: number; skipped: { data: string; task_id: string; motivo: string }[] }> {
  return withGenerationLock(generateWalk);
}

async function generateWalk(): Promise<{ generated: number; skipped: { data: string; task_id: string; motivo: string }[] }> {
  const autoTask = await loadAutoTasks();
  const walkTasks = autoTask.filter((a) => a.tipo === 'fixo').sort((a, b) => a.task_id.localeCompare(b.task_id));
  if (walkTasks.length === 0) {
    logger.warn('Nenhuma AutoTask com tipo=fixo cadastrada; tarefas de escala fixa não serão geradas.');
    return { generated: 0, skipped: [] };
  }
  const [designated, people, slots] = await Promise.all([
    loadDesignated(),
    loadPeople(),
    loadWalkSlots(),
  ]);
  const today = logicalDate(env.DEFAULT_TIMEZONE);
  const taskIds = walkTasks.map((w) => w.task_id);
  const { newDesignated, skipped } = fixedWalkAssignments(slots, people, designated, taskIds, today);

  let generated = 0;
  if (newDesignated.length > 0) {
    try {
      generated = await appendNewSlots(newDesignated);
    } catch (err) {
      logger.error('Ocorreu um erro ao adicionar as designações de escala fixa.', { error: (err as Error).message });
      return { generated: 0, skipped };
    }
  }

  if (skipped.length > 0) {
    logger.warn(`Designações de escala fixa não geradas: ${skipped.map((s) => `${s.data} [${s.task_id}] (${s.motivo})`).join(', ')}.`);
  }

  return { generated, skipped };
}

// ===== Flight tracker (uso pessoal, temporário) =====

// Checagem única diária: busca todas as rotas ativas, registra preço, atualiza melhor histórico
// e manda UMA mensagem consolidada (evita spam de várias mensagens por rota).
export async function runFlightDailyCheck(): Promise<void> {
  if (!env.FLIGHT_TRACKER_ENABLED || !env.FLIGHT_ALERT_PHONE) return;

  let routes;
  try {
    routes = await loadRoutes();
  } catch (err) {
    logger.error('Falha ao carregar rotas de voo', { error: (err as Error).message });
    return;
  }

  const ativas = routes.filter((r) => r.ativo);
  if (ativas.length === 0) return;

  const timestamp = nowIso();
  const hoje = localDate(env.DEFAULT_TIMEZONE);
  const linhas: string[] = [];

  for (const route of ativas) {
    const dataAlvo = pickDateForToday(route, hoje);
    const preco = await searchFlightPrice(route.origem, route.destino, dataAlvo, route.moeda);
    if (preco === null) {
      linhas.push(`${route.origem} → ${route.destino} (${dataAlvo}): sem cotação hoje.`);
      continue;
    }

    try {
      await appendPriceLog({
        timestamp, origem: route.origem, destino: route.destino, data: dataAlvo, preco, moeda: route.moeda,
      });
    } catch (err) {
      logger.error('Falha ao registrar preço de voo', { error: (err as Error).message });
    }

    const decision = decideAlert(route, dataAlvo, preco);

    if (decision.isNewBest) {
      try {
        await updateBestPrice({ ...route, melhorAteAgora: preco });
      } catch (err) {
        logger.error('Falha ao atualizar melhor preço de voo', { error: (err as Error).message });
      }
    }

    linhas.push(buildRouteLine(route, dataAlvo, preco, decision));
  }

  const result = await sendText(env.FLIGHT_ALERT_PHONE, linhas.join('\n'));
  if (!result.ok) logger.warn('Falha ao enviar resumo diário de voo', { error: result.error });
}

export function startScheduler(): void {
  const schedule = (hour: number, minute: number, slot: string) => {
    const expr = `${minute} ${hour} * * *`;
    if (!cron.validate(expr)) {
      logger.error(`Expressão cron inválida: "${expr}"`);
      return;
    }
    cron.schedule(
      expr,
      () => {
        runDailyReminders(slot).catch((err) =>
          logger.error('Erro não tratado na rotina diária', { error: (err as Error).message }),
        );
      },
      { timezone: env.DEFAULT_TIMEZONE },
    );
    
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    logger.info(`Agendador ativo (${slot}): todos os dias às ${hh}:${mm} (${env.DEFAULT_TIMEZONE})`);
  };

  schedule(env.REMINDER_HOUR, env.REMINDER_MINUTE, 'manha');
  schedule(env.REMINDER_HOUR_2, env.REMINDER_MINUTE_2, 'noite');
  cron.schedule(
    '0 4 * * *',
    () => {
      purgeOldDoneOnceTasks(14)
        .then((n) => logger.info(`Tarefas once antigas removidas: ${n}.`))
        .catch((err) =>
          logger.error('Falha na limpeza de tarefas once', { error: (err as Error).message }),
        );
    },
    { timezone: env.DEFAULT_TIMEZONE },
  );
  cron.schedule(
    '15 4 * * *',
    () => {
      purgeOldLetters()
        .then((n) => logger.info(`Cartas antigas removidas: ${n}.`))
        .catch((err) =>
          logger.error('Falha na limpeza de cartas', { error: (err as Error).message }),
        );
    },
    { timezone: env.DEFAULT_TIMEZONE },
  );

  cron.schedule(
    '20 4 * * *',
    () => {
      purgeOldSwaps()
        .then((n) => logger.info(`Pedidos de troca antigos removidos: ${n}.`))
        .catch((err) =>
          logger.error('Falha na limpeza de pedidos de troca', { error: (err as Error).message }),
        );
    },
    { timezone: env.DEFAULT_TIMEZONE },
  );

  // Limpeza diária da aba Mensagens (mantém só as últimas 48h).
  cron.schedule(
    '30 3 * * *',
    () => {
      pruneOldMessages(48)
        .then((n) => logger.info(`Limpeza de Mensagens: ${n} linhas removidas.`))
        .catch((err) =>
          logger.error('Falha na limpeza de Mensagens', { error: (err as Error).message }),
        );
    },
    { timezone: env.DEFAULT_TIMEZONE },
  );

  cron.schedule(
    '0 3 * * *',
    async () => {
      try {
        const { succ, fail, lastError } = await runMissedDesignated();
        if (fail === 0) logger.info(`Tarefas automáticas marcadas como 'missed': ${succ} marcadas.`);
        else logger.error(`Ocorreu um erro ao marcar as tarefas automáticas como 'missed': ${succ} foram corretamente marcadas enquanto ${fail} apresentaram erros. Último erro detectado:${lastError?.message}`)
      }
      catch (err) {
        logger.error(`Ocorreu um erro ao carregar os designados: ${ (err as Error).message }`)
      }
      try {
        const { generated } = await runDayGeneration();
        logger.info(`Geração de tarefas automáticas: ${generated} criadas.`);
      }
      catch (err) {
          logger.error('Erro ao carregar a planilha na geração de tarefas automáticas.', { error: (err as Error).message});
      }
      try {
        const { generated, skipped } = await runWalkGeneration();
        logger.info(`Geração de passeio do cachorro: ${generated} criadas, ${skipped.length} dias sem designação.`);
      }
      catch (err) {
        logger.error('Erro ao carregar a planilha na geração do passeio do cachorro.', { error: (err as Error).message });
      }
    },
    { timezone: env.DEFAULT_TIMEZONE},
  );

  // Flight tracker: checagem única às 10h, uma mensagem consolidada.
  cron.schedule(
    '0 10 * * *',
    () => {
      runFlightDailyCheck().catch((err) =>
        logger.error('Erro não tratado na checagem de voo', { error: (err as Error).message }),
      );
    },
    { timezone: env.DEFAULT_TIMEZONE },
  );
}

// Permite rodar manualmente: npm run send:now
if (require.main === module) {
  runDailyReminders()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error('Falha ao executar rotina manual', { error: (err as Error).message });
      process.exit(1);
    });
}