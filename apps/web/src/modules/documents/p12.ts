export function binaryString(bytes: Uint8Array) {
  const chunks: string[] = [];
  for (let index = 0; index < bytes.length; index += 16384)
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 16384)));
  return chunks.join('');
}

export async function makeDetached(
  pfx: Uint8Array,
  password: string,
  content: Uint8Array,
): Promise<string> {
  const { default: forge } = await import('node-forge');
  let bundle: import('node-forge').pkcs12.Pkcs12Pfx;
  try {
    bundle = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(binaryString(pfx)), true, password);
  } catch {
    throw new Error('PKCS#12 dosyası açılamadı. Dosyayı ve parolayı kontrol edin.');
  }
  const bags = bundle.safeContents.flatMap((group) => group.safeBags);
  const keys = bags.flatMap((bag) => (bag.key ? [bag.key] : []));
  const certificates = bags.flatMap((bag) => (bag.cert ? [bag.cert] : []));
  const key = keys[0];
  if (keys.length !== 1 || !key)
    throw new Error('Tek bir RSA imzalama anahtarı içeren PKCS#12 dosyası seçin.');
  const matching = certificates.filter((cert) => {
    const pub = cert.publicKey;
    return 'n' in pub && pub.n.compareTo(key.n) === 0 && pub.e.compareTo(key.e) === 0;
  });
  const certificate = matching[0];
  if (matching.length !== 1 || !certificate)
    throw new Error('İmza anahtarına ait tek bir sertifika bulunamadı.');
  const signed = forge.pkcs7.createSignedData();
  signed.content = forge.util.createBuffer(binaryString(content));
  signed.addCertificate(certificate);
  signed.addSigner({
    key,
    certificate,
    digestAlgorithm: '2.16.840.1.101.3.4.2.1',
    authenticatedAttributes: [
      { type: '1.2.840.113549.1.9.3', value: '1.2.840.113549.1.7.1' },
      { type: '1.2.840.113549.1.9.4' },
    ],
  });
  signed.sign({ detached: true });
  return forge.util.encode64(forge.asn1.toDer(signed.toAsn1()).getBytes());
}
