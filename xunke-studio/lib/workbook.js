import { zipSync, strToU8 } from 'fflate';

// A small write-only OOXML workbook. It never reads uploaded archives or executes formulas.
function xml(value) {
  return String(value ?? '').slice(0, 32767).toWellFormed()
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
}
function columnName(index) {
  let name = '';
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}
const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
const styleXml = `${decl}<styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><color rgb="FF233A34"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF193C35"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F6F3"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
class Worksheet {
  constructor(name) { this.name = name; this.rows = []; this.columns = []; this.autoFilter = null; }
  get columnCount() { return this.columns.length; }
  addRow(values) {
    const row = { values: [...values] };
    this.rows.push(row);
    while (this.columns.length < values.length) this.columns.push({ width: 36 });
    return row;
  }
  getRow(number) { return this.rows[number - 1]; }
  eachRow(callback) { this.rows.forEach((row, index) => callback(row, index + 1)); }
  toXml() {
    const last = `${columnName(Math.max(this.columnCount, 1))}${Math.max(this.rows.length, 1)}`;
    const cols = this.columns.map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${Math.max(1, Math.min(100, Number(column.width) || 36))}" customWidth="1"/>`).join('');
    const rows = this.rows.map((row, index) => {
      const number = index + 1;
      const style = number === 1 ? 1 : number % 2 === 0 ? 2 : 0;
      const cells = row.values.map((value, cellIndex) => {
        const ref = `${columnName(cellIndex + 1)}${number}`;
        if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}" s="${style}" t="n"><v>${value}</v></c>`;
        return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
      }).join('');
      return `<row r="${number}"${number === 1 ? ' ht="28" customHeight="1"' : ''}>${cells}</row>`;
    }).join('');
    const filter = this.autoFilter && this.columnCount ? `<autoFilter ref="A1:${columnName(this.columnCount)}${Math.max(1, this.rows.length)}"/>` : '';
    return `${decl}<worksheet xmlns="${ns}"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${cols}</cols><sheetData>${rows}</sheetData>${filter}</worksheet>`;
  }
}
export class Workbook {
  constructor() { this.worksheets = []; this.creator = 'Local Lead Studio'; this.created = new Date(); this.xlsx = { writeBuffer: async () => this.writeBuffer() }; }
  addWorksheet(name) { const sheet = new Worksheet(name); this.worksheets.push(sheet); return sheet; }
  writeBuffer() {
    const files = {};
    const add = (name, content) => { files[name] = strToU8(content); };
    add('[Content_Types].xml', `${decl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${this.worksheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
    add('_rels/.rels', `${decl}<Relationships xmlns="${relNs}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
    add('xl/workbook.xml', `${decl}<workbook xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${this.worksheets.map((sheet, index) => `<sheet name="${xml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>`);
    add('xl/_rels/workbook.xml.rels', `${decl}<Relationships xmlns="${relNs}">${this.worksheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${this.worksheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
    add('xl/styles.xml', styleXml);
    add('docProps/core.xml', `${decl}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>${xml(this.creator)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${this.created.toISOString()}</dcterms:created></cp:coreProperties>`);
    this.worksheets.forEach((sheet, index) => add(`xl/worksheets/sheet${index + 1}.xml`, sheet.toXml()));
    return Buffer.from(zipSync(files, { level: 6 }));
  }
}
export default { Workbook };
