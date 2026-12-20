# Sapebot — Lembretes de Tarefas automatizado via WhatsApp

Assistente de tarefas domésticas para repúblicas e casas compartilhadas, via **WhatsApp Cloud API**, usando **Google Sheets como fonte da verdade**. Pensado para grupos de **menos de 50 pessoas**.

Todos os dias, nos horários configurados (manhã e noite), o sistema lê a planilha e envia a cada pessoa as suas tarefas pendentes. As pessoas respondem pelo WhatsApp (`feito`, `pular`, `status`, `semana`, `ajuda`), o sistema interpreta e atualiza a planilha. Além das tarefas pessoais, o sistema cuida das **tarefas da casa** (rodízio automático), de **tarefas em grupo** (vínculo entre pessoas) e de um **modo férias**. Um administrador cria e gerencia tarefas pelo próprio WhatsApp.

## Sumário

- [Como funciona](#como-funciona)
- [Arquitetura](#arquitetura)
- [Modelo de dados](#modelo-de-dados)
- [Funcionalidades](#funcionalidades)
- [Regras de negócio](#regras-de-negocio)
- [Comandos do usuário](#comandos-do-usuario)
- [Comandos de administrador](#comandos-de-administrador)
- [SapeAwards (evento temporário)](#sapeawards-evento-temporario)
- [Rotinas agendadas](#rotinas-agendadas)
- [Segurança e privacidade](#seguranca-e-privacidade)
- [Limitações conhecidas](#limitacoes-conhecidas)

## Como funciona

O sistema tem dois fluxos independentes no mesmo processo:

**Saída (lembretes).** Uma rotina agendada lê a planilha, calcula as tarefas pendentes de cada pessoa e envia um lembrete individual. A mensagem é texto livre quando há uma conversa aberta (a pessoa interagiu nas últimas 24h) ou um template aprovado pela Meta quando o sistema precisa iniciar a conversa.

**Entrada (webhook).** Quando alguém responde, a Meta entrega a mensagem ao webhook. O sistema identifica a pessoa pelo telefone, interpreta o comando, atualiza a planilha e responde — sempre em texto livre, dentro da janela de conversa que a própria mensagem recebida abriu.

A planilha é a única fonte de verdade: não há banco de dados nem estado de sessão em memória. A cada operação o sistema relê o estado relevante, o que torna o comportamento previsível e fácil de inspecionar.

## Arquitetura

Camadas separadas, cada uma com uma responsabilidade única:

| Módulo | Papel |
|---|---|
| `config` | Lê e valida as variáveis de ambiente com `zod`. |
| `logger` | Logging simples; mascara segredos automaticamente. |
| `time` | Utilidades de data e fuso horário (via API `Intl`, sem dependências). |
| `parser` | Interpretação das respostas dos usuários (função pura). |
| `adminparser` | Interpretação dos comandos de administrador: tokenizer com aspas e flags (função pura). |
| `tasks` | Regras de negócio puras, incluindo a correspondência aproximada de nomes e descrições. |
| `autotask` | Regras das tarefas automáticas da casa (função pura). |
| `generictask` | Unifica tarefas normais e automáticas em uma lista numerada única. |
| `messaging` | Formatação das mensagens e predicados de histórico. |
| `sheets` | Único módulo que fala com o Google Sheets (leitura de abas, escrita em lote). |
| `whatsapp` | Envio pela Cloud API, com fila serial e rate limit. |
| `scheduler` | Rotinas agendadas (`node-cron`): lembretes, tarefas automáticas e limpeza. |
| `webhook` | Rotas da Meta: verificação (GET) e recebimento de mensagens (POST). |
| `csv` | Backup e edição offline (export/import). |

A lógica de domínio (`parser`, `adminparser`, `tasks`, `autotask`) é composta por funções puras, sem I/O — trivialmente testável e independente das integrações externas.

## Modelo de dados

As abas principais da planilha, com nomes exatos: `Pessoas`, `Tarefas`, `Mensagens`, `Config`.

**`Pessoas`** — quem recebe lembretes. Campos principais: `person_id`, `nome`, `whatsapp_e164`, `ativo`, `opt_in`, `timezone`, `ferias`. Só são contatadas pessoas com `ativo=TRUE` e `opt_in=TRUE`.

**`Tarefas`** — a fonte da verdade das tarefas. Campos principais: `task_id`, `person_id`, `descricao`, `data` (`YYYY-MM-DD`), `status` (`pending`/`done`/`skipped`/`cancelled`), `periodicidade` (`daily`/`weekly`/`once`), `cobrar` (`TRUE`/`FALSE`) e `grupo` (vínculo entre tarefas iguais de pessoas diferentes; vazio = sem vínculo), além de `last_reminder_at`, `completed_at` e `skip_until`.

**`Mensagens`** — histórico de toda interação (entrada e saída). Usada para idempotência, deduplicação e cálculo da janela de 24h. Preenchida automaticamente.

**`Config`** — flags de comportamento em pares `key,value` (ex.: `daily_reminder_enabled`, `send_no_task_message`).

> As tarefas automáticas da casa usam abas próprias, para a definição de cada tarefa e para o calendário/histórico de quem ficou responsável em cada dia. Outras abas auxiliares: `Cachorro` (escala fixa por dia da semana), `Cartas` (cartas entre moradores), `Trocas` (pedidos de troca de tarefas) e `Xs` (tabela do X, a punição da casa).

> As colunas de data são lidas como texto no formato `YYYY-MM-DD`. As comparações de data dependem disso.

## Funcionalidades

**Lembretes diários.** Cada pessoa recebe, de manhã e à noite, a lista numerada das suas tarefas pendentes do dia.

**Tarefas da casa (automáticas).** Tarefas coletivas — como tirar o lixo e lavar a louça — são geradas e distribuídas automaticamente entre as pessoas, com um rodízio justo que favorece quem tem cumprido melhor. Elas aparecem na mesma lista dos lembretes e são respondidas com `feito`, mas não podem ser puladas.

**Tarefas em grupo.** Tarefas iguais atribuídas a várias pessoas podem ser vinculadas por um grupo. Quando uma pessoa marca a sua como feita, as tarefas vinculadas das outras também são concluídas e cada uma recebe um aviso automático de que a tarefa saiu da sua lista.

**Modo férias.** A pessoa pode se declarar de férias e parar de receber as tarefas da casa enquanto estiver fora, voltando ao rodízio quando retornar. As tarefas pessoais diárias e semanais ficam pausadas (somem do lembrete, do `status` e da `semana`, e os dias de férias não contam como dias sem fazer no `admin report`); só as tarefas únicas (`once`) continuam sendo cobradas. A confirmação (`confirmar`) vale 1 minuto; depois disso o bot avisa que o pedido expirou e nada é alterado.

**Calendário da semana.** A pessoa pode consultar, a qualquer momento, suas tarefas dos próximos sete dias. As tarefas automáticas da casa são sorteadas só na virada do dia (3h), então os dias futuros são uma previsão: simulação Monte Carlo que sorteia quem faz ou não cada tarefa (pela chance estimada de cada pessoa) e reaplica a regra de atribuição dia a dia. Cada tarefa mostra a chance de ser dela; quanto mais distante o dia, menor a certeza. A escala fixa (cachorro) continua gerada com antecedência e aparece com 100%.

**Super admin.** Telefones em `SUPER_ADMIN_PHONES` (E.164 separados por vírgula) recebem do Gemini um prompt sem restrições e o modelo `GEMINI_MODEL_SUPERADMIN` (padrão `gemini-3.8-flash`, com fallback para `GEMINI_MODEL`). O Gemini lê toda a planilha por ferramentas (`listar_abas`, `ler_aba`, `buscar_mensagens`, `visao_pessoa`, `previsao_semana`), incluindo o corpo das cartas. A única escrita é `marcar_tarefa` (done/late/missed em `Designado`), que exige "sim" duas vezes, validado em código. Cada chamada de ferramenta é registrada no log (`AUDITORIA`). A autorização é só o telefone do remetente. `Mensagens` continua podada em 48h.

**Cartas entre moradores.** Um morador deixa uma carta para outro (`carta <nome> <mensagem>`); ela fica guardada na aba `Cartas` e entra no aviso do lembrete da manhã seguinte (`* Você tem mensagens não lidas`), em ciclo de 9h a 9h. O destinatário lê com `cartas`. Cartas lidas são apagadas após 7 dias e as nunca lidas após 30. Quem não tem tarefa, mas tem carta, recebe o bom dia com o aviso.

**Troca de tarefas automáticas.** Quem não puder fazer uma tarefa da casa pede a outro morador que assuma (`trocar tirar lixo quarta Joao`). O pedido (aba `Trocas`) só sai se a pessoa falou com o bot nas últimas 24h, vale 1 hora e é respondido com `sim`/`não`. Aceita a troca, a tarefa passa a ser de quem aceitou e quem pediu é avisado. Resposta fora do prazo cai no chat livre, que avisa que o pedido expirou.

**Saudação de bom dia.** Uma mensagem de "bom dia" recebe uma saudação com uma frase do dia, quando enviada no período da manhã.

**Tabela do X.** Punição da casa: cada morador tem uma quantidade de Xs (começa em 0, nunca expira; reset é manual na aba `Xs`). Admins dão Xs (`x add -p Joao 2 -m "louça acumulada"`); quem recebe é avisado se estiver na janela de 24h. Qualquer morador pode se perdoar (`x perdao <motivo>`, obrigatório), o que remove o X mais antigo e avisa todos na janela de 24h. Quando alguém chega a 3 Xs, todos na janela são avisados (a partir do 3º existem punições).

**Correspondência aproximada.** Comandos por descrição ou por nome (`feito lavar louça`, `admin add -p Joao ...`) toleram erros de digitação e variações. A semelhança é medida por distância de **Damerau-Levenshtein** (que conta inserções, remoções, trocas e transposições de letras); havendo empate entre candidatos, o sistema pede para desambiguar em vez de adivinhar.

## Regras de negócio

**Numeração estável sem estado de sessão.** A lista de tarefas é sempre recomputada e ordenada de forma determinística, então `feito 1` casa com o `1` do lembrete sem o sistema precisar guardar nada entre mensagens.

**Filtro de pendentes.** Uma tarefa é cobrada quando tem `status=pending`, `cobrar=TRUE`, não está pausada por `skip_until` e tem `data <= hoje` (evita cobrar tarefas `once` agendadas para o futuro).

**Virada de recorrentes.** Tarefas `daily`/`weekly` cuja instância ficou no passado voltam para `pending` no dia atual. Tarefas `once` nunca reiniciam.

**Janela de 24h.** Dentro da janela de conversa, as mensagens são texto livre. Fora dela, o sistema usa templates aprovados pela Meta, como exige a plataforma.

**Idempotência.** O mesmo lembrete (mesma pessoa, mesmas tarefas, mesma data) não é reenviado no mesmo dia, garantido por consulta à aba `Mensagens`.

**Robustez por pessoa.** Um telefone inválido ou um erro de API não derruba o lote: o erro é registrado e o processamento segue para os demais.

**Normalização de telefone (BR).** A identificação por telefone tolera a presença ou ausência do nono dígito em celulares brasileiros, comparando ambos os lados por uma chave canônica.

## Comandos do usuário

| Mensagem recebida | Comportamento |
|---|---|
| `feito <numero>` | Marca a tarefa `<numero>` como concluída e mostra o que ainda falta. |
| `feito <n1,n2,...>` | Marca várias tarefas de uma vez. |
| `feito` (1 pendente) | Marca a única tarefa pendente. |
| `feito` (várias pendentes) | Marca todas e avisa explicitamente. |
| `feito lavar louça` | Encontra a tarefa por descrição (avisa se houver ambiguidade). |
| `pular 1` | Pula a tarefa 1 só por hoje (não vale para tarefas da casa). |
| `status` | Lista o que ainda falta hoje. |
| `semana` | Mostra o calendário de tarefas dos próximos sete dias, com a chance de cada tarefa automática. |
| `ferias` / `voltar ferias` | Entra ou sai do modo férias (com confirmação em até 1 minuto). Nas férias, só tarefas únicas continuam sendo cobradas. |
| `trocar <tarefa> [dia] <nome>` | Pede a outro morador para assumir uma tarefa automática sua (ex.: `trocar tirar lixo quarta Joao`). O pedido vale 1 hora e só sai se a pessoa falou com o bot nas últimas 24h. |
| `sim` / `não` / `aceitar N` / `recusar N` | Responde a um pedido de troca recebido (N escolhe o pedido quando há vários). |
| `cancelar troca` | Cancela seus pedidos de troca abertos. |
| `carta <nome> <mensagem>` | Deixa uma carta para outro morador (ex.: `carta Carlos o jantar é às 20h`). Ela só chega no lembrete da manhã seguinte; com erro de digitação no nome, o bot pede confirmação (`sim`, em até 1 minuto). |
| `cartas` | Lê as cartas novas já entregues e as marca como lidas. |
| `x lista` | Mostra seus Xs ativos, com causa e data. |
| `x tabela` | Mostra a quantidade de Xs de cada morador. |
| `x perdao <motivo>` | Remove seu X mais antigo; o motivo é obrigatório e todos na janela de 24h são avisados. |
| `bom dia` | Responde com uma saudação da manhã. |
| `ajuda` | Mostra os comandos disponíveis. |
| qualquer outra coisa | Resposta padrão orientando a enviar `ajuda`. |
| número não cadastrado | Avisa que o número não está cadastrado e registra a mensagem. |

A interpretação é tolerante: normaliza acentos e maiúsculas, e reconhece variações como `feito`/`feita`/`concluído` ou `pular`/`adiar`.

## Comandos de administrador

Administradores gerenciam tarefas pelo WhatsApp, em comandos de linha única no estilo de flags (como uma linha de comando). O formato é:

```
admin <subcomando> <flags...>
```

Cada flag tem um significado fixo em todos os subcomandos; o valor vem logo após a flag, e a ordem das flags é livre:

| Flag | Significado |
|---|---|
| `-p <pessoa>` | Pessoa (nome ou `person_id`). No `add`, pode repetir para criar a tarefa para várias pessoas de uma vez. |
| `-m "<descrição>"` | Descrição da tarefa (use aspas se tiver espaços). |
| `-g <grupo>` | Grupo: vincula tarefas iguais entre pessoas (em `add`) e seleciona o grupo inteiro (em `remove` e `list`). |
| `-t <AAAA-MM-DD>` | Data da tarefa. |
| `-o` / `-w` / `-d` | Periodicidade: uma vez / semanal / diária. |

Subcomandos:

| Subcomando | Obrigatório | Opcional | O que faz |
|---|---|---|---|
| `add` | `-p`, `-m`, uma periodicidade | `-g`, `-t` | Cria a tarefa para cada pessoa em `-p`. Com `-g`, as tarefas criadas ficam vinculadas no grupo. |
| `remove` | `-m` e um de `-p` ou `-g` | — | Remove a tarefa de uma pessoa (`-p`) ou de todos no grupo (`-g`). |
| `list` | — | `-p` ou `-g` | Lista as tarefas em aberto (de todos, de uma pessoa ou de um grupo). |
| `report [dias]` | — | `-p` | Resumo para a reunião, nesta ordem: tarefas automáticas não feitas nos últimos `dias` (padrão 7) em ordem cronológica, com data e dia da semana, e as feitas com atraso marcadas como *atrasada*; tarefas diárias (1+ dia) e semanais (7+ dias) em aberto e não feitas; ranking da chance de cada pessoa fazer a próxima tarefa; quem melhorou e piorou (compara o período com o histórico da própria pessoa, ajustado pela casa; só com 2+ tarefas e evidência de mudança, senão fica sem sinalização); totais. |
| `analytics [dias]` | — | `-p` | Dados tratados da casa (padrão 30 dias): totais, taxa efetiva, carga por semana, tarefa mais perdida, chance de fazer a próxima tarefa por pessoa. `-p` mostra o detalhe de uma pessoa (por tarefa, sequência, exposição). |
| `score` | — | `-p` | Probabilidade estimada de cada pessoa ativa fazer a próxima tarefa (modelo Beta-Binomial ajustado por backtest, tardia conta meia), com limite inferior, contagens dos últimos 90 dias e peso de cota. `-p` mostra uma pessoa só. |

Exemplos:

```
admin add -p João -m "lavar a louça" -d
admin add -p João -m "lavar a louça" -d -g cozinha
admin add -p João -p Maria -m "lavar a louça" -d -g cozinha
admin add -p Maria -m "tirar o lixo" -w -t 2026-06-20
admin remove -p João -m "lavar a louça"
admin remove -g cozinha -m "lavar a louça"
admin list -p João
admin list -g cozinha
admin report
admin report 14
admin analytics
admin analytics 60 -p João
admin score
admin score -p João
```

Comandos de admin do X (mesmo formato de flags):

```
x add -p João -m "louça acumulada"
x add -p João 2 -m "louça acumulada"
x remove -p João
```

`x add` soma `n` Xs (padrão 1; `-m` opcional) e `x remove` tira os `n` Xs mais antigos da pessoa.

Mensagens de erro são amigáveis e trazem um exemplo de uso correto. Aspas curvas inseridas automaticamente por teclados de celular são normalizadas, então `"…"` e `“…”` funcionam igual.

## SapeAwards (evento temporário)

Jogo de apostas para a cerimônia SapeAwards, isolado em `src/sapeawards/`. Fica desligado enquanto `SAPEAWARDS_SPREADSHEET_ID` estiver vazio.

- **Planilha secreta** (`SAPEAWARDS_SPREADSHEET_ID`, aba `Vencedores`): `ordem | categoria | vencedor | vencedor_2 | vencedor_3 | livre | opcoes`, com os vencedores escritos como na aba `Pessoas`. Categoria livre (vencedor não é morador): `livre` marcado e `opcoes` separadas por `;` (mínimo 2); o vencedor é uma das opções (texto ou número) e as apostas em texto livre são aproximadas para a opção mais parecida. Só o bot e o organizador acessam; o bot lê os vencedores apenas no `sa reveal` e nunca os registra em log.
- **Estado** (aba `SapeAwards` da planilha principal): log de eventos só de inclusão (`ts | tipo | msg_id | telefone | person_id | nome | rodada | categoria | alvo | valor`). O jogo é reconstruído a partir do último `start`, então um restart no meio da cerimônia não perde nada.
- **Admin** (`ADMIN_PHONES`): `sa start [saldo]` (padrão 100), `sa next`, `sa fechar`, `sa reveal`, `sa leaderboard`, `sa end`, `sa status`.
- **Participantes** (moradores ou não): `entrar [nome]`, apostas `nome valor`, `nome tudo` ou `valor nome` (podem ser trocadas até `sa fechar`) e `saldo`. Os indicados são as pessoas ativas da aba `Pessoas`.
- **Regras:** o pote da categoria vai para quem acertou, proporcional à aposta e arredondado para cima; se ninguém acertar, o pote acumula para a próxima categoria; na última, as apostas acumuladas são devolvidas. A aposta mínima é 20% do saldo, arredondado para cima, e o aviso de cada categoria mostra o valor de cada um. Quem chega a 0 recebe 10 moedas emprestadas na próxima categoria, e a dívida é descontada no resultado final.
- **Votação ao vivo (depois da cerimônia):** `sa votar [segundos]` abre a próxima categoria da aba `Votacao` da planilha principal (coluna `categoria`), com timer (padrão 60 s, de 10 a 300); `sa votar fechar` encerra antes; `sa votar reiniciar` volta para a 1ª. Só quem entrou no SapeAwards vota, mandando só o nome (indicados: ativos da aba `Pessoas`), podendo trocar até o fim. Rostos dos indicados (opcional) ficam em `telao-rostos.ts` (`person_id` → JPEG em base64). `sa telao` devolve o link do telão (`/sapeawards/telao?t=...`, token derivado da planilha secreta), uma página que se atualiza sozinha. A votação é cega: o telão mostra só o timer e o total de votos; no fim, uma roleta de rostos revela o vencedor, e o resultado vai para o WhatsApp 6 s depois. Os votos ficam só em memória.
- **Mensagens:** só os participantes recebem os avisos, enviados em paralelo e fora da fila normal (`sendTextNow`). Comandos que o bot já reconhece continuam no fluxo normal, e mensagens do jogo não entram na aba `Mensagens`.

Para remover: apague `src/sapeawards/`, o gancho `withoutSapeAwards` em `src/webhook.ts`, o `sapeAwardsRouter` em `src/index.ts`, a variável em `src/config.ts`, esta seção e as abas `SapeAwards` e `Votacao`.

## Rotinas agendadas

Rotinas independentes rodam via `node-cron`, no fuso configurado:

- **Lembretes diários**, de manhã e à noite.
- **Tarefas da casa**: fechamento das pendências do dia anterior e geração da próxima janela de responsáveis.
- **Limpeza da aba `Mensagens`**, mantendo apenas os registros recentes — o suficiente para idempotência, deduplicação e janela de 24h.

Como o agendamento vive dentro do processo, ele exige uma instância sempre ativa. Em planos que "dormem", use uma instância always-on ou um cron job do provedor disparando a rotina.

## Segurança e privacidade

- Segredos nunca aparecem em log: o logger mascara campos sensíveis e o cliente de WhatsApp registra apenas o erro retornado pela Meta.
- Variáveis de ambiente (tokens da Meta, credenciais do Google) ficam fora do versionamento.
- Comandos de administrador são restritos aos telefones autorizados, e o webhook valida a assinatura `X-Hub-Signature-256` de cada requisição.
- Opt-in obrigatório: só são contatadas pessoas que consentiram (`ativo=TRUE` e `opt_in=TRUE`), conforme exigência da Meta e boa prática.

## Limitações conhecidas

- **Concorrência:** a planilha opera por "última escrita vence". Para menos de 50 pessoas o risco de corrida é desprezível; volumes maiores pedem um banco de dados.
- **`feito` com várias pendentes** marca todas e avisa, sem confirmação em duas etapas (decisão deliberada para não guardar estado de sessão).
- **Telefones:** a identificação depende de o número enviado pela Meta casar com o cadastro; a normalização cobre o nono dígito, mas cadastros divergentes ainda precisam de ajuste manual.
- **Parser de CSV** simples (RFC 4180 básico), adequado para reimportar arquivos exportados pelo próprio sistema.
