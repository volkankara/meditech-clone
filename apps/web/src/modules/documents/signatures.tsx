import { organizationQuery } from '../../shared/api';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Download, FileSignature, PenLine } from 'lucide-react';
import { managesDocs, pageOf, signatureInput, signatureRow, type DocRow } from '@portal/contracts';
import { queryString, useAction, useActor, useRead, write } from '../../shared/api';
import { RegisterPanel } from '../../shared/register-panel';
import {
  Button,
  ErrorLine,
  Field,
  Footer,
  formatDate,
  Heading,
  Modal,
  useListParams,
} from '../../shared/ui';
import { downloadUrl, useDocuments } from './api';
import { binaryString, makeDetached } from './p12';

export function FileLink({
  id,
  version,
  archived = false,
}: {
  id: number;
  version: number;
  archived?: boolean;
}) {
  return (
    <a className="text-link" download href={downloadUrl(id, version, archived)}>
      <Download size={15} />
      Dosya · v{version}
    </a>
  );
}
const signOptions = z.object({ mode: z.enum(['p12', 'p7s']) });
function SignForm({ doc, close }: { doc: DocRow; close: () => void }) {
  const form = useForm<z.infer<typeof signOptions>>({
    resolver: zodResolver(signOptions),
    defaultValues: { mode: 'p12' },
  });
  const certificate = form.watch('mode') === 'p12',
    fileInput = useRef<HTMLInputElement>(null),
    pass = useRef<HTMLInputElement>(null);
  const submit = useAction(async ({ mode }: z.infer<typeof signOptions>) => {
    const file = fileInput.current?.files?.[0];
    const isCertificate = mode === 'p12';
    if (!file || file.size === 0 || file.size > (isCertificate ? 2 * 1024 * 1024 : 256 * 1024))
      throw new Error(
        isCertificate
          ? 'En fazla 2 MB boyutunda bir PKCS#12 dosyası seçin.'
          : 'En fazla 256 KB boyutunda bir ayrık CMS dosyası seçin.',
      );
    const bytes = new Uint8Array(await file.arrayBuffer());
    let cms: string;
    if (isCertificate) {
      const response = await fetch(downloadUrl(doc.id, doc.version), { credentials: 'same-origin' });
      if (!response.ok) throw new Error('İmzalanacak belge sürümü indirilemedi.');
      cms = await makeDetached(
        bytes,
        pass.current?.value ?? '',
        new Uint8Array(await response.arrayBuffer()),
      );
    } else cms = btoa(binaryString(bytes));
    return write(
      '/documents/signatures',
      signatureInput.parse({ documentId: doc.id, version: doc.version, cms }),
    );
  }, close);
  return (
    <Modal title="Belge sürümünü imzala" description={doc.title + ' · v' + doc.version} close={close}>
      <form onSubmit={form.handleSubmit((v) => submit.mutate(v))}>
        <FileLink id={doc.id} version={doc.version} />
        <Field label="İmza yöntemi">
          <select {...form.register('mode')}>
            <option value="p12">PKCS#12 sertifikasıyla imzala</option>
            <option value="p7s">Hazır ayrık imza yükle (.p7s)</option>
          </select>
        </Field>
        <Field
          label={certificate ? 'RSA sertifikası ve anahtarı (.p12, .pfx)' : 'Ayrık CMS imzası (.p7s)'}
        >
          <input
            key={certificate ? 'cert' : 'proof'}
            type="file"
            required
            accept={certificate ? '.p12,.pfx' : '.p7s,.cms,application/pkcs7-signature'}
            ref={fileInput}
          />
        </Field>
        {certificate && (
          <>
            <Field label="Sertifika parolası">
              <input type="password" autoComplete="off" ref={pass} />
            </Field>
            <p className="form-caption">
              Sertifika dosyası ve parolası tarayıcınızda işlenir. Sunucuya yalnızca oluşturulan imza
              iletilir.
            </p>
          </>
        )}
        <p className="form-caption">
          Portal imzanın bu dosyayla eşleşmesini doğrular. Sertifika zinciri ve iptal durumu bu kontrolde
          değerlendirilmez.
        </p>
        <ErrorLine error={submit.error} />
        <Footer
          close={close}
          pending={submit.isPending}
          label={certificate ? 'İmzala ve kaydet' : 'İmzayı doğrula ve kaydet'}
        />
      </form>
    </Modal>
  );
}
export function DigitalSignaturePage() {
  const list = useListParams(),
    [doc, setDoc] = useState<DocRow | null>(null);
  const query = useDocuments({ q: list.params.get('q') ?? '', status: 'published', page: list.page });
  return (
    <>
      <Heading
        title="Dijital İmza"
        description="İmzalamak veya ayrık imza yüklemek için yayındaki belge sürümünü seçin."
      >
        <Link className="text-link" to="/dokumanlar/e-imzali">
          <FileSignature size={16} />
          E-imzalı Belgeler
        </Link>
      </Heading>
      <RegisterPanel
        list={list}
        query={query}
        search="Yayındaki belge veya kategori ara…"
        emptyTitle="İmzalanabilecek yayımlanmış belge yok"
        emptyDescription="Genel Dokümanlarda onaylanıp yayımlanan sürümler burada görünür."
        rowKey={(r) => r.id}
        columns={[
          { name: 'Belge', cell: (r) => <b>{r.title}</b> },
          { name: 'Kategori', cell: (r) => r.categoryName },
          { name: 'Dosya', cell: (r) => <FileLink id={r.id} version={r.version} /> },
          {
            name: 'İşlem',
            cell: (r) => (
              <Button tone="outline" onClick={() => setDoc(r)}>
                <PenLine size={15} />
                İmzala
              </Button>
            ),
          },
        ]}
      />
      {doc && <SignForm doc={doc} close={() => setDoc(null)} />}
    </>
  );
}
export function SignedPage() {
  const list = useListParams(),
    user = useActor(),
    query = useRead(
      '/documents/signatures' + queryString({ q: list.params.get('q') ?? '', page: list.page }),
      pageOf(signatureRow),
    );
  return (
    <>
      <Heading
        title="E-imzalı Belgeler"
        description="İmzayı, imzacı sertifikasını ve imzalanan dosyanın tam sürümünü inceleyin."
      >
        {managesDocs(user.role) && (
          <Link className="text-link" to="/dokumanlar/dijital-imza">
            <PenLine size={16} />
            Belge imzala
          </Link>
        )}
      </Heading>
      <RegisterPanel
        list={list}
        query={query}
        search="Belge, imzacı veya sertifika izi ara…"
        emptyTitle="E-imzalı belge kaydı yok"
        emptyDescription="Erişiminiz olan sürümlerin doğrulanmış imzaları burada listelenir."
        rowKey={(r) => r.id}
        columns={[
          {
            name: 'Belge',
            cell: (r) => (
              <span className="register-name">
                <b>{r.title}</b>
                <FileLink id={r.documentId} version={r.version} archived={r.archived} />
              </span>
            ),
          },
          {
            name: 'İmzacı sertifikası',
            cell: (r) => (
              <span className="register-name">
                <b>{r.signer}</b>
                <details>
                  <summary>Sertifika parmak izi</summary>
                  <small className="fingerprint">SHA-256 · {r.fingerprint}</small>
                </details>
              </span>
            ),
          },
          { name: 'Doğrulama', cell: (r) => formatDate(r.verifiedAt, true) },
          { name: 'Kaydeden', cell: (r) => r.recordedBy },
          {
            name: 'Ayrık imza',
            cell: (r) => (
              <a className="text-link" download href={'/api/documents/signatures/' + r.id + '/download' + organizationQuery()}>
                <Download size={15} />
                .p7s indir
              </a>
            ),
          },
        ]}
      />
    </>
  );
}
