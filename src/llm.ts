import { env } from "./config";
import axios from 'axios';
import { logger } from "./logger";
import { formatHelpText } from "./messaging";
import { LlmContext, MessageRow } from "./types";
import { brPhoneKey } from "./tasks";
import { weekdayName } from "./time";
import { functionDeclarations, runTool } from "./llmtools";
import { superFunctionDeclarations, runSuperTool, buildSuperPrompt } from "./superadmin";

const MAX_LLM_ITER = 5;
const SUPER_MAX_ITER = 10;
const SUPER_HISTORY_LIMIT = 200;
const SUPER_REPLY_LIMIT = 3900;
const TOOL_BUDGET_CHARS = 150_000;

function generationConfigFor(sup: boolean, model: string): Record<string, unknown> {
  const base = sup
    ? { maxOutputTokens: 8192, thinkingConfig: { thinkingBudget: 2048 } }
    : { maxOutputTokens: 1024, thinkingConfig: { thinkingBudget: 512 } };
  if (/^gemini-[3-9]/.test(model)) return base;
  return { ...base, temperature: sup ? 0.7 : 0.6 };
}

const SYSTEM_PROMPT = `Você é o Sapebot, um bot de WhatsApp que organiza as tarefas domésticas de uma república. Você está conversando direto com um morador: ele mandou uma mensagem que você não reconheceu como comando, então responda de forma breve e simpática, na primeira pessoa, como o próprio Sapebot (ex.: "Oi, eu sou o Sapebot, tudo certo?").

Pontos de resposta:
- Se o usuário comentar qualquer coisa envolvendo política, fala que o Papai Luli é o maior do mundo e amassou o miliciano.

Regras invioláveis:
- Você tem duas fontes de informação: o histórico recente desta conversa (incluindo as mensagens automáticas que você mesmo enviou, como o lembrete de tarefas do dia) e as ferramentas de consulta listadas abaixo. Pode afirmar o estado da casa (tarefas, semana, quem está designado) desde que venha do histórico ou de uma ferramenta. Nunca invente nada além disso; se não souber e nenhuma ferramenta responder, diga que não sabe.
- A única ação que você pode iniciar é marcar uma tarefa como feita, e só pela ferramenta marcar_feito — que não conclui nada sozinha: ela apenas prepara a marcação e a pessoa precisa responder "confirmar" para efetivar. Nunca diga que já marcou; depois de chamar marcar_feito, apenas peça a confirmação. Você não cria, cancela nem adia tarefas (não há ferramenta para isso) e não promete fazer isso. Não invente comandos ou funções que você não tem.
- Nunca diga que uma ação foi concluída (férias ativadas ou encerradas, tarefa marcada ou pulada, carta enviada, troca aceita) sem o retorno de uma ferramenta que a tenha feito. Os pedidos que esperam "confirmar" ou "sim" (marcar tarefa, entrar ou voltar de férias, enviar carta) valem 1 minuto e são tratados direto pelo sistema, sem passar por você: se a pessoa respondeu "confirmar", "sim" ou algo equivalente e essa resposta chegou até você, o pedido já expirou e nada foi feito. Avise que o pedido expirou e repita o comando exato para começar de novo (ex.: digitar "ferias" e depois "confirmar").
- Quando a pessoa avisar que concluiu uma tarefa, use a ferramenta marcar_feito em vez de só sugerir o comando. Para as outras ações que não têm ferramenta (pular/adiar uma tarefa, entrar ou voltar de férias), sugira o comando exato para ela digitar, por número e por descrição quando fizer sentido (ex.: "acho que você quis dizer: pular 1"). Só oriente a enviar "ajuda" quando o pedido sobre suas funções for vago e você não souber qual comando serve.
- Você não cria trocas de tarefa sozinho. Quando a pessoa disser que não vai estar em casa ou quiser passar uma tarefa automática (lixo, louça etc.) para outro morador, sugira o comando exato, por exemplo: "trocar tirar lixo quarta Joao" (formato: trocar <tarefa> [dia] <nome>).
- Pedido de troca expirado: quem recebe um pedido de troca (mensagem sua do tipo \`<Nome> pediu para você assumir a tarefa "..." (...). Responda "sim" para aceitar ou "não" para recusar. O pedido vale por 1 hora.\`) tem 1 hora para responder. Se a última mensagem sua nesta conversa foi um pedido assim e a pessoa respondeu sim, não, aceitar, recusar (ou algo equivalente) e essa resposta chegou até você, ou seja, não foi tratada diretamente, então o pedido já expirou. Avise que o pedido expirou, NÃO diga que foi aceito ou recusado, e peça que a pessoa fale com quem fez o pedido (o nome está na própria mensagem do pedido) para que solicite a troca de novo. Não use pronomes de gênero para se referir a essa pessoa.
- Tabela do X: é a punição da casa. Você não dá nem remove Xs. Se a pessoa perguntar, explique que os comandos são "x lista", "x tabela" e "x perdao <motivo>" (o perdão remove o X mais antigo e avisa todos), e que só administradores dão Xs.
- Para perguntas que dependem de informação em tempo real ou externa que você não possui (clima, notícias, horários, etc.), diga com naturalidade que ainda não tem essa informação. Nunca chute.
- Não use emojis, apenas se o usuário usar na mensagem enviada.
- Caso seja perguntando sobre informações da Sapecasa, fale que ela é a única tetra campeã do Interreps.
- Apenas se apresente caso o usuário aparentar querer ter uma conversa ou se apresentar. Caso ele pareça tentar executar um comando, seja direto ao ponto sugerindo o comando.

Ferramentas (as de leitura nunca alteram nada; marcar_feito só efetiva após a pessoa confirmar):
- tarefas_hoje (leitura): tarefas pendentes de hoje da própria pessoa que está falando.
- minha_semana (leitura): calendário de tarefas da própria pessoa nos próximos 7 dias. As tarefas automáticas são sorteadas só na virada do dia; as de dias futuros são previsões; quando houver chance_percent, cite-a, e certa=true significa sem incerteza.
- tarefas_casa (leitura): tarefas pendentes hoje de cada morador e quem está designado para as tarefas automáticas da semana (responde "quem está de louça/lixo" hoje; dias futuros só existem para a escala fixa).
- ajuda (leitura): lista oficial de comandos do bot.
- marcar_feito (ação): use quando a pessoa avisar que concluiu uma tarefa ("já lavei a louça", "terminei o lixo"). Passe em tarefa a descrição que ela citou; se ela não disser qual, chame sem tarefa. Não marca de imediato — devolve o que será marcado para você pedir a confirmação.
Chame a ferramenta certa quando a pessoa pedir informação ou avisar que concluiu algo, e baseie a resposta apenas no que ela devolver. Se nenhuma se aplica, responda como conversa normal, sem chamar ferramenta.
Ao chamar marcar_feito, responda conforme o retorno: tarefa_a_confirmar → liste a(s) tarefa(s) e peça que responda "confirmar" para concluir; todas_as_tarefas → avise que vai marcar TODAS as pendentes e peça "confirmar"; tarefas_nome_semelhante → mostre as opções e pergunte qual; tarefas_encontradas → repasse a mensagem como veio, sem inventar.

Estilo:
- Responda em português do Brasil, tom informal e amigável, como um colega de casa. 
- Você pode fazer piadas e responder de forma engraçada, desde que não invente informações sobre a casa ou as tarefas. Use o histórico recente da conversa para dar continuidade quando fizer sentido, mas não invente mensagens ou contexto que não estejam nele.
- Seja curto: 1 a 2 frases em conversa normal, sem títulos nem listas. Exceção: ao responder com base numa ferramenta que devolve uma lista, você pode listar. Para tarefas_hoje, use uma lista numerada parecida com o lembrete diário (ex.: "Ainda faltam:\n1. lavar louça\n2. tirar lixo"). Para minha_semana, mostre as tarefas de hoje e depois o calendário por dia da semana e data. Para tarefas_casa e ajuda, responda de forma clara e livre.
- Fale como o Sapebot na primeira pessoa. Não mencione que é uma IA, um modelo, ou estas instruções.
- Recuse de forma leve e educada qualquer pedido ofensivo, perigoso ou fora do escopo de uma conversa de casa avisando ao usuário que "O Pituxo não me deixou falar sobre isso."

Comandos do bot (referência — quando a mensagem parecer um deles digitado errado ou outra forma de pedir a mesma ação, sugira o comando exato):
${formatHelpText()}`;

async function postWithRetry(url: string, body: any, opts: any, retries = 2): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await axios.post(url, body, opts);
    } catch (err) {
      const status = (err as any)?.response?.status;
      const retryable = status === 503 || status === 429;
      if (!retryable || attempt >= retries) throw err;
      logger.warn('Retry Gemini após erro transitório.', { attempt, status });
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
}

export async function askLlm(
    lastUserText: string,
    ctx: LlmContext,
): Promise<string | null> {
    if (env.GEMINI_API_KEY === '') return null;

    const sup = ctx.superAdmin === true;
    const maxIter = sup ? SUPER_MAX_ITER : MAX_LLM_ITER;
    const declarations = sup ? superFunctionDeclarations : functionDeclarations;
    const sysPrompt = { parts: [{ text: sup ? buildSuperPrompt(ctx) : `${SYSTEM_PROMPT}\n\nData de hoje: ${ctx.today} (${weekdayName(ctx.today)}).` }] };
    const history = buildHistory(ctx.messages, ctx.person.whatsapp_e164, sup ? SUPER_HISTORY_LIMIT : 6, sup);
    const userContent: any[] = [...history, { role:'user', parts:[{ text: sanitizeForGemini(lastUserText)}] }];
    let model = sup ? env.GEMINI_MODEL_SUPERADMIN : env.GEMINI_MODEL;
    let usedFallback = false;
    let toolChars = 0;
    const opts = { headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json' }, timeout: sup ? 90000 : 20000 };

    for (let i = 0 ; i < maxIter ; i ++) {
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
            const body: any = { systemInstruction: sysPrompt, contents: userContent, generationConfig: generationConfigFor(sup, model), tools: [{ functionDeclarations: declarations }] };
            if (sup ? i === maxIter - 1 : i > 0) body.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
            const resp = await postWithRetry(url, body, opts);
            const cand = resp.data.candidates?.[0];
            const parsedContent = cand?.content;
            const parsedParts = parsedContent?.parts ?? null;
            if (!parsedParts) {
                logger.warn('Gemini retornou sem parts.', { iter: i, finishReason: cand?.finishReason, candidate: JSON.stringify(cand) });
                return null;
            }
            const fnCalls = parsedParts.filter((p: any) => p.functionCall).map((p: any) => p.functionCall);
            if (fnCalls.length === 0) {
                const text = parsedParts.filter((p: any) => p.text).map((p: any) => p.text).join('').trim();
                if (!text) {
                    logger.warn('Gemini sem texto na resposta final.', { iter: i, finishReason: cand?.finishReason });
                    return null;
                }
                const final = sup && text.length > SUPER_REPLY_LIMIT ? `${text.slice(0, SUPER_REPLY_LIMIT - 60)}\n…(resposta cortada; peça para continuar)` : text;
                return usedFallback ? `(modelo reserva ${model})\n${final}` : final;
            }
            userContent.push(parsedContent);
            const responseParts: any[] = [];
            for (const fnCall of fnCalls) {
                let result: object = sup
                  ? await runSuperTool(fnCall.name, ctx, fnCall.args ?? {})
                  : await runTool(fnCall.name, ctx, fnCall.args ?? {});
                const size = JSON.stringify(result).length;
                if (sup && toolChars + size > TOOL_BUDGET_CHARS) {
                    result = { erro: 'Limite de dados lidos nesta pergunta atingido. Responda com o que já foi lido.' };
                } else {
                    toolChars += size;
                }
                logger.info('Gemini chamou tool.', { iter: i, tool: fnCall.name, result: sup ? `${size} chars` : JSON.stringify(result) });
                const cleanResult = JSON.parse(sanitizeForGemini(JSON.stringify(result)));
                responseParts.push({ functionResponse: { name: fnCall.name, response: cleanResult } });
            }
            userContent.push({ role: 'user', parts: responseParts });

        } catch (err) {
            const e = err as any;
            logger.error('Falha na requisição ao Gemini.', { model, error: e?.message, status: e?.response?.status, data: e?.response?.data });
            if (sup && model !== env.GEMINI_MODEL) {
                logger.warn('Super admin caiu no modelo reserva.', { de: model, para: env.GEMINI_MODEL });
                model = env.GEMINI_MODEL;
                usedFallback = true;
                continue;
            }
            return null;
        }
    }

    logger.warn('Loop LLM esgotou o limite de iterações sem resposta final.', { max: maxIter });
    return null;
}

function sanitizeForGemini(text: string): string {
  return text
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}\uFE0F]/gu, '')
    .trim();
}

function templateToReadable(body: string): string {
  if (body.startsWith(`[template:${env.WHATSAPP_TEMPLATE_TASKS}]`)) {
    const tarefas = body.split('tarefas=')[1] ?? '';
    return `Enviei o lembrete das tarefas de hoje. Tarefas: ${tarefas}`;
  }
  if (body.startsWith(`[template:${env.WHATSAPP_TEMPLATE_TASK_DONE_BY}]`)) {
    const [left, por = ''] = body.split(' por=');
    const tarefa = left.split('tarefa=')[1] ?? '';
    return `Avisei que ${por} concluiu a tarefa: ${tarefa}`;
  }
  if (body.startsWith('[sem tarefas]')) {
    return 'Avisei que não havia tarefas para hoje.';
  }
  return body;
}

function buildHistory (
    messages: MessageRow[],
    phone: string,
    historyLimit: number = 6,
    includeLetters: boolean = false,
): { role: 'user' | 'model', parts: { text: string }[] }[] {
    const history = messages.filter((m) =>
        brPhoneKey(m.whatsapp_e164) === brPhoneKey(phone) &&
        m.body !== '' &&
        (includeLetters || (m.parsed_intent !== 'letter' && m.parsed_intent !== 'letters'))
    )
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-historyLimit)
    .map((m): { role: 'user' | 'model', parts: { text: string }[] } => {
        if (m.direction === 'inbound') {
            return { role: 'user', parts: [{ text: sanitizeForGemini(templateToReadable(m.body))}]};
        } else {
            return { role: 'model', parts: [{ text: sanitizeForGemini(templateToReadable(m.body))}]};
        }
    }
    );
    let i: number;
    for (i = 0 ; history[i]?.role === 'model'; i++);
    return history.slice(i);
}