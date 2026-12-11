const sectionNames = {
  'Kontrollü dokümanlar':'Belge Merkezi', 'Ortak alanlar':'Ortak Alanlar', 'Belge kabulü':'Belge Kabul',
};
export function filehubNav(page) {
  return page.getByRole('navigation',{name:'FileHub bölümleri'});
}
export async function selectFilehubSection(page, section) {
  const nav=filehubNav(page);
  await nav.waitFor({timeout:25000});
  const button=nav.getByRole('button',{name:sectionNames[section] ?? section,exact:typeof section==='string'});
  if (!await button.isVisible()) await nav.locator('summary').click();
  const name=await button.textContent();
  await button.click();
  await nav.locator('button[aria-current="page"]').filter({hasText:name}).waitFor({state:'attached'});
}
