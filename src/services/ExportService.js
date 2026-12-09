import { saveAs } from 'file-saver';
import { convertToExcel } from '../utils/excelConverter.js';
import { buildEnhancedExport } from '../utils/enhancedExport.js';

const ExportService = {
  exportAsJson(actions, filename = 'session.json') {
    const blob = new Blob([JSON.stringify(actions, null, 2)], { type: 'application/json' });
    saveAs(blob, filename);
  },
  exportAsExcel(actions, filename = 'session.xlsx') {
    const buffer = convertToExcel(actions);
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    saveAs(blob, filename);
  },
  exportAsEnhancedJson(taggedElements, filename = 'enhanced-export.json') {
    const data = buildEnhancedExport(taggedElements);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    saveAs(blob, filename);
  },
};
export default ExportService;
