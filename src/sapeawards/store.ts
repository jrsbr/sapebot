import { google, sheets_v4 } from 'googleapis';
import { env } from '../config';
import { SA_TIPOS, type SaEvent, type SaSheetRow, type SaTipo } from './game';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];
const TIMEOUT = { timeout: 10_000 };

export const SA_TAB = 'SapeAwards';
export const SA_SECRET_TAB = 'Vencedores';
export const SA_HEADER = ['ts', 'tipo', 'msg_id', 'telefone', 'person_id', 'nome', 'rodada', 'categoria', 'alvo', 'valor'];

let client: sheets_v4.Sheets | null = null;

function getClient(): sheets_v4.Sheets {
  if (client) return client;
  const auth = new google.auth.JWT({
    email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key: env.GOOGLE_PRIVATE_KEY,
    scopes: SCOPES,
  });
  client = google.sheets({ version: 'v4', auth });
  return client;
}

function toRecords(matrix: unknown[][]): SaSheetRow[] {
  if (matrix.length === 0) return [];
  const header = (matrix[0] ?? []).map((h) => String(h ?? '').trim().toLowerCase());
  return matrix.slice(1).map((arr, idx) => {
    const values: Record<string, string> = {};
    header.forEach((h, i) => {
      if (h) values[h] = arr[i] == null ? '' : String(arr[i]);
    });
    return { row: idx + 2, values };
  });
}

function toEvent(v: Record<string, string>): SaEvent | null {
  const tipo = (v['tipo'] ?? '').trim() as SaTipo;
  if (!SA_TIPOS.includes(tipo)) return null;
  return {
    ts: v['ts'] ?? '',
    tipo,
    msgId: v['msg_id'] ?? '',
    tel: v['telefone'] ?? '',
    personId: v['person_id'] ?? '',
    nome: v['nome'] ?? '',
    rodada: Number(v['rodada'] || 0),
    categoria: v['categoria'] ?? '',
    alvo: v['alvo'] ?? '',
    valor: Number(v['valor'] || 0),
  };
}

function toRow(e: SaEvent): string[] {
  return [e.ts, e.tipo, e.msgId, e.tel, e.personId, e.nome, String(e.rodada), e.categoria, e.alvo, String(e.valor)];
}

export async function loadSaEvents(): Promise<SaEvent[]> {
  const res = await getClient().spreadsheets.values.get(
    { spreadsheetId: env.GOOGLE_SHEETS_SPREADSHEET_ID, range: SA_TAB, valueRenderOption: 'FORMATTED_VALUE' },
    TIMEOUT,
  );
  const matrix = (res.data.values ?? []) as unknown[][];
  const header = (matrix[0] ?? []).map((h) => String(h ?? '').trim().toLowerCase());
  if (!header.includes('tipo')) throw new Error(`aba ${SA_TAB} sem cabeçalho`);
  return toRecords(matrix)
    .map((r) => toEvent(r.values))
    .filter((e): e is SaEvent => e !== null);
}

export async function appendSaEvents(events: SaEvent[]): Promise<void> {
  if (events.length === 0) return;
  await getClient().spreadsheets.values.append(
    {
      spreadsheetId: env.GOOGLE_SHEETS_SPREADSHEET_ID,
      range: `${SA_TAB}!A1`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: events.map(toRow) },
    },
    TIMEOUT,
  );
}

export async function loadSecretRows(): Promise<SaSheetRow[]> {
  const res = await getClient().spreadsheets.values.get(
    { spreadsheetId: env.SAPEAWARDS_SPREADSHEET_ID, range: SA_SECRET_TAB, valueRenderOption: 'FORMATTED_VALUE' },
    TIMEOUT,
  );
  return toRecords((res.data.values ?? []) as unknown[][]);
}

export const SA_LIVE_TAB = 'Votacao';

export async function loadLiveCategories(): Promise<string[]> {
  const res = await getClient().spreadsheets.values.get(
    { spreadsheetId: env.GOOGLE_SHEETS_SPREADSHEET_ID, range: SA_LIVE_TAB, valueRenderOption: 'FORMATTED_VALUE' },
    TIMEOUT,
  );
  return toRecords((res.data.values ?? []) as unknown[][])
    .map((r) => (r.values['categoria'] ?? '').trim())
    .filter(Boolean);
}
