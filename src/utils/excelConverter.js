import XLSX from 'xlsx';

export function convertToExcel(actions) {
  const rows = actions.map(a => ({
    'URL': a.url || '', 'Action': a.actionType, 'InputType': a.inputType || '', 'LocatorType': a.locatorType || '',
    'LocatorValue': a.locatorValues?.[0] || '', 'LocatorValue2': a.locatorValues?.[1] || '', 'LocatorValue3': a.locatorValues?.[2] || '',
    'LocatorValue4': a.locatorValues?.[3] || '', 'LocatorValue5': a.locatorValues?.[4] || '', 'LocatorValue6': a.locatorValues?.[5] || '',
    'LocatorValue7': a.locatorValues?.[6] || '',
    'Value': a.actionType === 'visual-check' && a.visualCheckData ? JSON.stringify(a.visualCheckData) : (a.value || ''),
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Flow');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}
