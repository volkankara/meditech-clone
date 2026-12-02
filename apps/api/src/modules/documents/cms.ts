import { X509Certificate } from 'node:crypto';
import { fromBER } from 'asn1js';
import { ContentInfo, SignedData } from 'pkijs';
import { ensure, HttpError } from '../../shared/http';

export async function verifyDetached(encoded: string, bytes: Buffer) {
  const cms = Buffer.from(encoded, 'base64');
  ensure(
    cms.length <= 256 * 1024 && cms.toString('base64') === encoded,
    422,
    'İmza dosyası geçersiz veya çok büyük.',
  );
  try {
    const parsed = fromBER(Uint8Array.from(cms).buffer);
    ensure(parsed.offset === cms.length, 422, 'CMS dosyası okunamadı.');
    const info = new ContentInfo({ schema: parsed.result });
    ensure(info.contentType === ContentInfo.SIGNED_DATA, 422, 'Ayrık CMS imza dosyası seçin.');
    const signed = new SignedData({ schema: info.content });
    ensure(
      signed.encapContentInfo.eContent === undefined &&
        signed.encapContentInfo.eContentType === ContentInfo.DATA &&
        signed.signerInfos.length === 1,
      422,
      'Tek imzacı içeren, dosyadan ayrı bir CMS imzası gerekir.',
    );
    const digest = signed.signerInfos[0]!.digestAlgorithm.algorithmId;
    ensure(
      ['2.16.840.1.101.3.4.2.1', '2.16.840.1.101.3.4.2.2', '2.16.840.1.101.3.4.2.3'].includes(digest),
      422,
      'SHA-256, SHA-384 veya SHA-512 imzası gerekir.',
    );
    const result = await signed.verify({
      signer: 0,
      data: Uint8Array.from(bytes).buffer,
      checkChain: false,
      extendedMode: true,
    });
    ensure(
      result.signatureVerified === true && result.signerCertificate,
      422,
      'İmza ile bu sürümün içeriği eşleşmiyor.',
    );
    const cert = new X509Certificate(Buffer.from(result.signerCertificate.toSchema(true).toBER(false)));
    return { cms, signer: cert.subject, fingerprint: cert.fingerprint256 };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(422, 'CMS imzası bu dosya sürümü için doğrulanamadı.');
  }
}
