// Small deterministic PDF writer for the staging archive. Text is ASCII and escaped for PDF literal strings.
const text = value => String(value ?? '').normalize('NFKD').replace(/[^ -~]/g,'?').replace(/[\\()]/g,'\\$&')

export function annualPdf(archive) {
  const lines = [
    'ERT annual training archive | ' + archive.year,
    'Synthetic staging record',
    ...(archive.progress ? ['Completed vessels: ' + archive.progress.completedVessels + ' / ' + archive.progress.vessels,
      'Completed crews: ' + archive.progress.completedCrews + ' / ' + archive.progress.requiredCrews] : []),
    '', 'Schedule revisions',
    ...archive.events.map(event => [
      event.record.vessel, 'Crew ' + event.cohort, 'rev. ' + event.revision, event.recorded_on,
      event.record.status, event.reviewRequired ? 'Review: Crew not applicable' : '', event.record.startsOn ?? 'unconfirmed', event.record.endsOn ?? ''
    ].join(' | ')),
    '', 'Structured training completions',
    ...archive.completions.flatMap(entry => [
      [entry.vessel, entry.crew, entry.completedOn, entry.jobId, 'rev. ' + entry.version, entry.reviewRequired ? 'Review: Crew not applicable' : ''].join(' | '),
      ...entry.attendance.map(row => '  ' + row.sessionDate + ' | ' + row.className + ' | Session ' +
        (row.slot ?? 1) + ' | ' + row.attendees + ' attendees')
    ])
  ]
  const objects = [null,null,null,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  const pages = []
  for (let offset = 0; offset < lines.length; offset += 42) {
    const page = objects.length
    pages.push(page)
    const pageLines = lines.slice(offset,offset+42)
    const content = 'BT /F1 9 Tf 13 TL 44 740 Td ' + pageLines.map(line => '(' + text(line) + ') Tj T*').join('\n') + ' ET'
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
      (page + 1) + ' 0 R >>', '<< /Length ' + Buffer.byteLength(content) + ' >>\nstream\n' + content + '\nendstream')
  }
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = '<< /Type /Pages /Kids [' + pages.map(page => page + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>'
  let pdf = '%PDF-1.4\n'
  const xref = ['0000000000 65535 f \n']
  for (let id = 1; id < objects.length; id++) {
    xref.push(String(Buffer.byteLength(pdf)).padStart(10,'0') + ' 00000 n \n')
    pdf += id + ' 0 obj\n' + objects[id] + '\nendobj\n'
  }
  const position = Buffer.byteLength(pdf)
  pdf += 'xref\n0 ' + xref.length + '\n' + xref.join('') +
    'trailer\n<< /Size ' + xref.length + ' /Root 1 0 R >>\nstartxref\n' + position + '\n%%EOF\n'
  return Buffer.from(pdf)
}
