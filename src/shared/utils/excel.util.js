'use strict';

const ExcelJS = require('exceljs');

const exportRowsToXlsxBuffer = async ({ sheetName = 'Report', columns, rows }) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);

  const excelColumns = columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width || 20,
  }));

  ws.columns = excelColumns;

  // Normalize values to Excel-friendly primitives.
  ws.addRows(
    rows.map((r) => {
      const out = {};
      for (const c of columns) out[c.key] = r[c.key];
      return out;
    })
  );

  // Basic formatting for header.
  ws.getRow(1).font = { bold: true };

  return wb.xlsx.writeBuffer();
};

module.exports = { exportRowsToXlsxBuffer };

