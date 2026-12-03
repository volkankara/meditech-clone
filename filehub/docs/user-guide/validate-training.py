"""Read-only structural QA; page images still require complete visual review."""
from pathlib import Path
from zipfile import ZipFile
import argparse
import hashlib
import json
from lxml import etree
from pypdf import PdfReader

parser = argparse.ArgumentParser()
parser.add_argument('--pdf', required=True)
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
reference = root/'artifacts/documents/FileHub-Tum-Sistem-Kullanim-Kilavuzu.docx'
output = root/'artifacts/documents/FileHub-Egitim-ve-Kullanim-Dokumani.docx'
ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
assert sha(reference) == 'fc5a0079d541c1319e5402cfc3d909d3a936aa85245aa6131a068c24c872ffca'
with ZipFile(reference) as original, ZipFile(output) as final:
    preserved = ['word/styles.xml', 'word/numbering.xml', 'word/theme/theme1.xml', 'word/fontTable.xml']
    assert all(original.read(part) == final.read(part) for part in preserved)
    old_xml = etree.fromstring(original.read('word/document.xml'))
    xml = etree.fromstring(final.read('word/document.xml'))
    assert etree.tostring(old_xml.find('.//w:sectPr', ns)) == etree.tostring(xml.find('.//w:sectPr', ns))
    anchors = set(xml.xpath('//w:bookmarkStart/@w:name', namespaces=ns))
    links = xml.xpath('//w:hyperlink/@w:anchor', namespaces=ns)
    assert set(links) <= anchors
    text = ' '.join(xml.xpath('//w:t/text()', namespaces=ns))
    assert '\ufffd' not in text
    assert not any(marker in text for marker in ['TODO', 'PLACEHOLDER', 'LocalAdmin!', 'TrainingOnly!', 'TrainingReady!'])
pdf_path = Path(args.pdf)
reader = PdfReader(pdf_path)
page_ids = {page.indirect_reference.idnum for page in reader.pages}
pdf_links = 0
for page in reader.pages:
    assert len((page.extract_text() or '').strip()) >= 130, 'Blank or unexpectedly short page'
    assert '\ufffd' not in (page.extract_text() or '')
    for annotation in page.get('/Annots', []):
        obj = annotation.get_object()
        if obj.get('/Subtype') != '/Link':
            continue
        pdf_links += 1
        destination = obj.get('/Dest')
        if destination is None:
            action = obj.get('/A', {}).get_object() if hasattr(obj.get('/A', {}), 'get_object') else obj.get('/A', {})
            assert action.get('/S') == '/GoTo', 'Unexpected external PDF action'
            destination = action.get('/D')
        assert isinstance(destination, list) and destination[0].idnum in page_ids, 'Invalid PDF page target'
assert len(reader.pages) == len(list(pdf_path.parent.glob('page-*.png')))
print(json.dumps({
    'docxSha256': sha(output), 'pdfSha256': sha(pdf_path),
    'referenceSha256': sha(reference), 'preservedParts': preserved,
    'sectionPropertiesPreserved': True, 'docxLinks': len(links),
    'pdfLinks': pdf_links, 'pdfPages': len(reader.pages),
    'allLinkTargetsValid': True, 'noUnexpectedBlankPages': True,
    'noPlaceholderOrSyntheticPasswordsInText': True,
}, ensure_ascii=False, indent=2))
