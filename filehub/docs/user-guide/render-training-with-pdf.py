"""Pass-through to the canonical bundled skill renderer, retaining its PDF."""
import os
import runpy
import sys
from pathlib import Path
skill=Path(os.environ['FILEHUB_DOCX_SKILL'])
sys.argv=[str(skill/'render_docx.py'),*sys.argv[1:],'--emit_pdf']
runpy.run_path(str(skill/'render_docx.py'),run_name='__main__')
