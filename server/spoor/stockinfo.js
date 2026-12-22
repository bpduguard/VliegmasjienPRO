// What we know about each family of rolling stock: builder, years of building (or of
// entering service, `inService`), how many were built or ordered (`fleet`: trainsets,
// coaches or locomotives; for the FLIRT those of NS), top speed in km/h and the Dutch Wikipedia articles
// that describe it (also the source of these facts, and of the photo). Used by the
// Depot and the train panel. Pure data + one lookup.

export const STOCK = {
  // Netherlands
  VIRM: { name: 'VIRM (dubbeldekker)', fleet: 178, builder: 'Talbot / Bombardier', built: '1991–2009', vmax: 160, articles: ['Verlengd interregiomaterieel'] },
  ICM: { name: 'ICM (Koploper)', fleet: 144, builder: 'Talbot', inService: '1977–1994', vmax: 160, articles: ['Intercitymaterieel'] },
  DDZ: { name: 'DDZ (dubbeldekker)', fleet: 50, builder: 'Talbot / Adtranz', built: '1991–1998', note: { en: 'rebuilt 2009–2014', nl: 'verbouwd 2009–2014' }, vmax: 140, articles: ['Dubbeldekker Zonering'] },
  SLT: { name: 'Sprinter Lighttrain', fleet: 131, builder: 'Bombardier / Siemens', inService: '2009', vmax: 140, articles: ['Sprinter Lighttrain'] },
  SNG: { name: 'Sprinter Nieuwe Generatie', fleet: 206, builder: 'CAF', inService: '2018', vmax: 160, articles: ['Sprinter Nieuwe Generatie'] },
  ICNG: { name: 'Intercity Nieuwe Generatie', fleet: 109, builder: 'Alstom', built: '2018–', vmax: 200, articles: ['Intercity Nieuwe Generatie'] },
  FLIRT: { name: 'Stadler FLIRT', fleet: 58, builder: 'Stadler', built: '2015–', vmax: 160, articles: ['NS FLIRT', 'Stadler FLIRT'] },
  GTW: { name: 'Stadler GTW (Spurt)', builder: 'Stadler', inService: '2006–2012', vmax: 140, articles: ['Spurt (trein)', 'Stadler GTW'] },
  WINK: { name: 'Stadler WINK', fleet: 18, builder: 'Stadler', built: '2019–2020', vmax: 140, articles: ['Stadler WINK'] },
  LINT: { name: 'Alstom Coradia LINT', builder: 'Alstom', vmax: 120, articles: ['Coradia LINT (Nederland)', 'Alstom Coradia'] },
  // Belgium: multiple units
  AM08: { name: 'AM/MS 08 Desiro', fleet: 305, builder: 'Siemens / Bombardier', inService: '2011–2016', vmax: 160, articles: ['MR08'] },
  AM96: { name: 'AM/MS 96', fleet: 120, builder: 'Bombardier', built: '1996–2000', vmax: 160, articles: ['MS96'] },
  AM86: { name: 'AM/MS 86 (Sprinter)', fleet: 52, builder: 'BN / ACEC', built: '1986–1991', vmax: 120, articles: ['MS86'] },
  AM80: { name: 'AM/MS 80 (Break)', fleet: 140, builder: 'La Brugeoise et Nivelles', built: '1979–1985', vmax: 160, articles: ['MS80'] },
  AM75: { name: 'AM/MS 75', fleet: 44, builder: 'La Brugeoise et Nivelles', built: '1975–1977', vmax: 140, articles: ['MS75'] },
  AM62: { name: 'AM/MS 62', fleet: 120, built: '1962–1965', vmax: 130, articles: ['MS62'] },
  AM41: { name: 'MW 41 (diesel)', fleet: 96, builder: 'Alstom', built: '2000–2002', vmax: 120, articles: ['MW41'] },
  // Belgium: coaches
  M7: { name: 'M7', fleet: 747, builder: 'Bombardier / Alstom', built: '2015–', vmax: 200, articles: ['M7 (spoorwegrijtuig)'] },
  M6: { name: 'M6', fleet: 492, builder: 'Bombardier / Alstom', built: '1999–2011', vmax: 160, articles: ['M6 (spoorwegrijtuig)'] },
  M5: { name: 'M5', fleet: 130, articles: ['M5 (spoorwegrijtuig)'] },
  M4: { name: 'M4', fleet: 580, articles: ['M4 (spoorwegrijtuig)'] },
  I11: { name: 'I11', fleet: 163, builder: 'Bombardier', built: '1995–1997', vmax: 200, articles: ['I11 (spoorwegrijtuig)'] },
  I10: { name: 'I10', fleet: 91, builder: 'La Brugeoise et Nivelles', inService: '1987', vmax: 160, articles: ['I10 (spoorwegrijtuig)'] },
  // Belgium: locomotives
  HLE18: { name: 'HLE 18 / 19 (Siemens)', fleet: 120, builder: 'Siemens', inService: '2009–2012', vmax: 200, articles: ['HLE 18 en 19'] },
  HLE13: { name: 'HLE 13', fleet: 60, builder: 'Alstom', inService: '1997–2001', vmax: 200, articles: ['HLE 13'] },
  HLE21: { name: 'HLE 21', fleet: 60, builder: 'La Brugeoise et Nivelles', inService: '1984–1988', vmax: 160, articles: ['HLE 21'] },
  HLE27: { name: 'HLE 27', fleet: 60, builder: 'La Brugeoise et Nivelles', inService: '1981–1984', vmax: 160, articles: ['HLE 27'] },
  HLE28: { name: 'HLE 28 / 29 (Traxx)', fleet: 48, builder: 'Bombardier', inService: '2007–2010', vmax: 160, articles: ['HLE 28 (Bombardier)'] },
  // international
  ICE: { name: 'ICE 3neo', builder: 'Siemens', inService: '2022', articles: ['ICE 3neo', 'ICE 3'] },
  E320: { name: 'Eurostar e320', builder: 'Siemens', inService: '2015', vmax: 320, articles: ['Eurostar e320'] },
  PBKA: { name: 'TGV PBKA (Eurostar, ex-Thalys)', builder: 'GEC Alsthom', built: '1996–1997', vmax: 320, articles: ['TGV PBKA'] }
};

const ALIAS = { HLE19: 'HLE18', HLE29: 'HLE28', EST: 'E320', EUROSTAR: 'E320', TGVPB: 'PBKA', MS75: 'AM75', MR08: 'AM08' };

// "AM80M" → AM80, "M6BUH" → M6, "Virm-6" → VIRM, "GTW-E 2/8 Arriva" → GTW,
// "WI-WI Arriva" → WINK. Anything unknown comes back in capitals without punctuation.
export function stockFamily(t) {
  const s = String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const a = Object.keys(ALIAS).find((k) => s.startsWith(k));
  if (a) return ALIAS[a];
  if (/^WIWI/.test(s) || /^WINK/.test(s)) return 'WINK';
  const m = /^(HLE\d\d|HLD\d\d|(?:AM|MS|MW)\d\d|[MI]\d+)/.exec(s);
  if (m) return m[1].replace(/^(MW|MS)/, 'AM');
  const m2 = /^(ICNG|VIRM|SNG|SLT|FLIRT|ICM|DDZ|ICE|E320|GTW|LINT|PBKA)/.exec(s);
  return m2 ? m2[1] : s;
}
