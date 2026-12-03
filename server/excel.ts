import ExcelJS from 'exceljs';
import type { StoredRequest } from './domain.js';

const bogotaClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Bogota',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function addIdentification(book: ExcelJS.Workbook, request: StoredRequest) {
  const sheet = book.addWorksheet('Identificación');
  const applicant = request.payload.applicant;
  const time = Object.fromEntries(
    bogotaClock.formatToParts(request.registeredAt).map(({ type, value }) => [type, Number(value)]),
  );
  // Excel dates have no time zone. Store the Bogotá wall-clock components in the serial value.
  const registeredAt = new Date(
    Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second),
  );
  sheet.columns = [
    { header: 'Dato', width: 32 },
    { header: 'Valor', width: 60 },
  ];
  sheet.addRows([
    ['Número de radicado', request.reference],
    ['Fecha de radicación (Bogotá)', registeredAt],
    ['Nombre del solicitante', applicant.name],
    ['Número de cédula', applicant.document],
    ['Correo electrónico', applicant.email],
  ]);

  const header = sheet.getRow(1);
  header.height = 24;
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF234C46' } };
    cell.alignment = { vertical: 'middle' };
  });
  for (let index = 2; index <= sheet.rowCount; index++) {
    const row = sheet.getRow(index);
    const label = row.getCell(1);
    const value = row.getCell(2);
    const lines = typeof value.value === 'string' ? Math.ceil(value.value.length / 48) : 1;
    row.height = Math.max(24, lines * 18 + 6);
    label.font = { bold: true, color: { argb: 'FF234C46' } };
    label.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2F0' } };
    label.alignment = { vertical: 'middle' };
    value.alignment = { wrapText: true, vertical: 'middle', horizontal: 'left' };
    value.numFmt = value.value instanceof Date ? 'dd/mm/yyyy hh:mm:ss' : '@';
  }
}

export async function generateExcel(r: StoredRequest, includeIdentification = false) {
  const book = new ExcelJS.Workbook();
  book.creator = 'Agencia APP de Medellín';
  book.created = r.registeredAt;
  const sheet = book.addWorksheet('Respuestas', { views: [{ state: 'frozen', ySplit: 1 }] });
  // Each active question is a column in the original questionnaire order.
  sheet.columns = r.questions.map((q) => ({ header: q.label, key: q.name, width: 42 }));
  const values = r.questions.map((q) => {
    const value = r.answers[q.name];
    if (q.name === 'latitude')
      return `${r.answers.latitude}, ${r.answers.longitude}${r.answers.address ? '\n' + r.answers.address : ''}`;
    if (q.name === 'projectId')
      return `${r.answers.projectId} · ${r.answers.previousProject?.name ?? ''}`;
    if (q.name === 'requestType')
      return value === 'new' ? 'Nueva solicitud' : 'Modificación de solicitud anterior';
    return Array.isArray(value) ? value.join('\n') : (value ?? '');
  });
  sheet.addRow(values);
  sheet.getRow(1).height = 64;
  sheet.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF234C46' } };
    c.alignment = { wrapText: true, vertical: 'middle' };
  });
  sheet.getRow(2).height = 120;
  sheet.getRow(2).eachCell((c) => {
    // Strings remain OOXML strings, never formula objects, even for =, +, -, @.
    c.alignment = { wrapText: true, vertical: 'top' };
    if (typeof c.value === 'string') c.numFmt = '@';
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 2, column: r.questions.length } };
  if (includeIdentification) addIdentification(book, r);
  return {
    filename: `Encuesta_Costos_${r.year}_${r.sequence.padStart(2, '0')}.xlsx`,
    content: Buffer.from(await book.xlsx.writeBuffer()),
  };
}
