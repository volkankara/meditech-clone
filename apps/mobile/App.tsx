import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  InputAccessoryView,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { z } from 'zod';
import { changed, session, type Actor } from '../../packages/contracts/src/common';
import {
  organizationContext,
  reportRow,
  reportStatus,
  site,
} from '../../packages/contracts/src/operations';
import {
  api,
  clearPending,
  errorText,
  HttpError,
  loadPending,
  savePending,
  storage,
  storagePrefix,
  type Pending,
} from './service';

type Site = z.infer<typeof site>;
type Report = z.infer<typeof reportRow>;
type UserSession = { token: string; actor: Actor };
type Fail = (error: unknown) => void;

function Button({
  label,
  onPress,
  disabled,
  secondary,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, secondary && s.secondary, (pressed || disabled) && s.dim]}
    >
      <Text style={[s.buttonText, secondary && s.secondaryText]}>{label}</Text>
    </Pressable>
  );
}
function FieldTitle({ children }: { children: string }) {
  return <Text style={s.label}>{children}</Text>;
}
function Failure({ message }: { message: string }) {
  return message ? (
    <Text accessibilityRole="alert" style={s.error}>
      {message}
    </Text>
  ) : null;
}

function Login({ onLogin }: { onLogin: (user: UserSession) => void }) {
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit() {
    setBusy(true);
    setError('');
    try {
      const { token } = await api(
        '/auth/mobile/login',
        z.object({ token: z.string().min(1) }),
        undefined,
        undefined,
        { email: email.trim(), password },
      );
      const result = await api('/auth/session', session, token);
      if (!result.user) throw new Error();
      await storage.save(storagePrefix() + '.session', token);
      onLogin({ token, actor: result.user });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={s.card}>
      <Text style={s.title}>Çalışan girişi</Text>
      <FieldTitle>Kurumsal e-posta</FieldTitle>
      <TextInput
        accessibilityLabel="Kurumsal e-posta"
        testID="email"
        style={s.input}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        autoComplete="email"
        value={email}
        onChangeText={setEmail}
      />
      <FieldTitle>Parola</FieldTitle>
      <TextInput
        accessibilityLabel="Parola"
        testID="password"
        style={s.input}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="current-password"
        value={password}
        onChangeText={setPassword}
      />
      <Failure message={error} />
      <Button label="Giriş yap" disabled={busy || !email.trim() || !password} onPress={submit} />
    </View>
  );
}
function Reports({
  place,
  org,
  user,
  fail,
  revision,
}: {
  place: Site;
  org: number;
  user: UserSession;
  fail: Fail;
  revision: number;
}) {
  const prefix = storagePrefix() + '.' + user.actor.id + '.' + org + '.' + place.id;
  const key = prefix + '.pending';
  const path = '/safety/workplaces/' + place.id + '/reports';
  const [rows, setRows] = useState<Report[]>([]),
    [detail, setDetail] = useState<Report | null>(null);
  const [pending, setPending] = useState<Pending | null>(null),
    [text, setText] = useState('');
  const [compose, setCompose] = useState(false),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(''),
    [tick, setTick] = useState(0);
  const lock = useRef(false);
  const handle = useCallback(
    (e: unknown) => {
      if (e instanceof HttpError && e.status === 401) fail(e);
      else setError(errorText(e));
    },
    [fail],
  );
  useEffect(() => {
    let live = true;
    async function refresh() {
      try {
        const [saved, last, items] = await Promise.all([
          loadPending(key),
          storage.read(prefix + '.last'),
          api(path + '/mine?limit=50', z.array(reportRow), user.token, org),
        ]);
        const selected = last
          ? (items.find((r) => String(r.id) === last) ??
            (await api(path + '/mine?id=' + Number(last), z.array(reportRow), user.token, org))[0])
          : null;
        if (!live) return;
        setRows(items);
        setDetail(selected ?? null);
        setPending(saved);
        if (saved) {
          setCompose(true);
          setText(saved.description);
        }
        setReady(true);
        setError('');
      } catch (e) {
        if (live) {
          setReady(false);
          handle(e);
        }
      }
    }
    void refresh();
    return () => {
      live = false;
    };
  }, [key, org, path, prefix, user.token, tick, revision, handle]);
  async function submit() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const draft = pending ?? (await savePending(key, text.trim()));
      setPending(draft);
      const result = await api(path, changed, user.token, org, draft);
      await storage.save(prefix + '.last', String(result.id));
      await clearPending(key);
      setPending(null);
      setText('');
      setCompose(false);
      setReady(false);
      setTick((v) => v + 1);
    } catch (e) {
      handle(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function view(id: number | null) {
    try {
      if (id) await storage.save(prefix + '.last', String(id));
      else await storage.clear(prefix + '.last');
      setReady(false);
      setTick((v) => v + 1);
    } catch (e) {
      handle(e);
    }
  }
  if (!ready)
    return (
      <View style={s.card}>
        {error ? (
          <>
            <Failure message={error} />
            <Button secondary label="Tekrar dene" onPress={() => setTick((v) => v + 1)} />
          </>
        ) : (
          <ActivityIndicator color={accent} />
        )}
      </View>
    );
  return (
    <View style={s.stack}>
      <Failure message={error} />
      {compose ? (
        <View style={s.card}>
          <Text style={s.title}>Ramak kala bildir</Text>
          <Text style={s.meta}>Olay yeri · {place.name}</Text>
          <FieldTitle>Olay açıklaması</FieldTitle>
          <TextInput
            accessibilityLabel="Olay açıklaması"
            testID="description"
            style={[s.input, s.area]}
            multiline
            inputAccessoryViewID={Platform.OS === 'ios' ? 'report-keyboard' : undefined}
            maxLength={3000}
            placeholder="Ne oldu, nerede oldu?"
            value={text}
            onChangeText={setText}
            editable={!pending && !busy}
          />
          {Platform.OS === 'ios' && (
            <InputAccessoryView nativeID="report-keyboard" backgroundColor="#eff1f5">
              <Pressable accessibilityRole="button" onPress={Keyboard.dismiss} style={s.keyboardDone}>
                <Text style={s.secondaryText}>Bitti</Text>
              </Pressable>
            </InputAccessoryView>
          )}
          {pending && (
            <Text style={s.meta}>
              Gönderim teyidi bekleniyor. Tekrar gönderdiğinizde aynı işlem numarası kullanılır.
            </Text>
          )}
          <Button
            label={pending ? 'Tekrar gönder' : 'Bildirimi gönder'}
            onPress={submit}
            disabled={busy || !text.trim()}
          />
          {!pending && (
            <Button label="Vazgeç" secondary onPress={() => setCompose(false)} disabled={busy} />
          )}
        </View>
      ) : (
        <>
          {detail && (
            <View style={s.card}>
              <Text style={s.meta}>{place.name} · Ramak kala</Text>
              <Text style={s.title}>Bildirim #{detail.id}</Text>
              <Text style={[s.status, !detail.assessment && !detail.actionId && s.awaitingReview]}>{reportStatus(detail)}</Text>
              <Text style={s.body}>{detail.description}</Text>
              {detail.assessment && (
                <>
                  <FieldTitle>Uzman değerlendirmesi</FieldTitle>
                  <Text style={s.body}>{detail.assessment}</Text>
                </>
              )}
              <Button secondary label="Durumu yenile" onPress={() => view(detail.id)} />
              <Button secondary label="Bildirimlerime dön" onPress={() => view(null)} />
            </View>
          )}
          {!detail && (
            <>
              <Button label="Ramak kala bildir" onPress={() => setCompose(true)} />
              <View style={s.card}>
                <Text style={s.title}>Bildirimlerim</Text>
                {rows.length === 0 && <Text style={s.meta}>Bu işyerinde henüz bildiriminiz yok.</Text>}
                {rows.map((row) => (
                  <Pressable
                    accessibilityRole="button"
                    key={row.id}
                    onPress={() => view(row.id)}
                    style={s.row}
                  >
                    <Text style={s.label}>
                      #{row.id} · {reportStatus(row)}
                    </Text>
                    <Text style={s.meta} numberOfLines={2}>
                      {row.description}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
        </>
      )}
    </View>
  );
}
function Workspace({
  user,
  logout,
  fail,
  revision,
}: {
  user: UserSession;
  logout: () => void;
  fail: Fail;
  revision: number;
}) {
  const scope = storagePrefix() + '.' + user.actor.id;
  const [org, setOrg] = useState<number | null>(null),
    [places, setPlaces] = useState<Site[]>([]),
    [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState(''),
    [ready, setReady] = useState(false),
    [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const stored = Number(await storage.read(scope + '.org'));
        const orgId =
          org ?? user.actor.organizations.find((o) => o.id === stored)?.id ?? user.actor.organizationId;
        const ctx = await api('/organization/context', organizationContext, user.token, orgId);
        const last = Number(await storage.read(scope + '.' + orgId + '.site'));
        if (!live) return;
        setOrg(orgId);
        setPlaces(ctx.sites);
        setSelected(ctx.sites.find((o) => o.id === last)?.id ?? ctx.sites[0]?.id ?? null);
        setReady(true);
        setError('');
      } catch (e) {
        if (live) {
          setReady(false);
          if (e instanceof HttpError && e.status === 401) fail(e);
          else setError(errorText(e));
        }
      }
    }
    void load();
    return () => {
      live = false;
    };
  }, [org, scope, user, fail, reload, revision]);
  const place = places.find((v) => v.id === selected);
  return (
    <View style={s.stack}>
      <View style={s.card}>
        <Text style={s.meta}>{user.actor.name}</Text>
        <Text style={s.title}>
          {user.actor.organizations.find((o) => o.id === org)?.name ?? 'Çalışma alanım'}
        </Text>
        {user.actor.organizations.length > 1 &&
          user.actor.organizations.map((o) => (
            <Button
              key={o.id}
              label={o.name}
              secondary
              disabled={org === o.id}
              onPress={async () => {
                try {
                  await storage.save(scope + '.org', String(o.id));
                  setReady(false);
                  setOrg(o.id);
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            />
          ))}
        {ready && (
          <>
            <FieldTitle>İşyeri</FieldTitle>
            <View style={s.chips}>
              {places.map((o) => (
                <Pressable
                  key={o.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: o.id === selected }}
                  onPress={async () => {
                    try {
                      await storage.save(scope + '.' + org + '.site', String(o.id));
                      setSelected(o.id);
                    } catch (e) {
                      setError(errorText(e));
                    }
                  }}
                  style={[s.chip, o.id === selected && s.activeChip]}
                >
                  <Text style={[s.chipText, o.id === selected && s.selectedText]}>{o.name}</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}
        {ready && !places.length && (
          <Text style={s.meta}>İşyeri erişimi için kurum yöneticinize başvurun.</Text>
        )}
        <Failure message={error} />
        {!ready &&
          (error ? (
            <Button label="Tekrar dene" onPress={() => setReload((v) => v + 1)} />
          ) : (
            <ActivityIndicator color={accent} />
          ))}
      </View>
      {ready && place && org && (
        <Reports
          key={org + '.' + place.id}
          place={place}
          org={org}
          user={user}
          fail={fail}
          revision={revision}
        />
      )}
      <Button label="Oturumu kapat" secondary onPress={logout} />
    </View>
  );
}
export default function App() {
  const [user, setUser] = useState<UserSession | null>(null),
    [boot, setBoot] = useState(true),
    [error, setError] = useState(''),
    [rev, setRev] = useState(0);
  const expire = useCallback(() => {
    setUser(null);
    void storage.clear(storagePrefix() + '.session').catch(() => {});
  }, []);
  async function restore() {
    setBoot(true);
    setError('');
    try {
      const token = await storage.read(storagePrefix() + '.session');
      if (token) {
        const result = await api('/auth/session', session, token);
        if (result.user) setUser({ token, actor: result.user });
        else expire();
      }
      setBoot(false);
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    void restore();
    const sub = AppState.addEventListener('change', (v) => {
      if (v === 'active') setRev((n) => n + 1);
    });
    return () => sub.remove();
  }, []);
  async function logout() {
    if (!user) return;
    try {
      await api('/auth/logout', z.null(), user.token, undefined, {});
      await storage.clear(storagePrefix() + '.session');
      setUser(null);
      setError('');
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) expire();
      else setError(errorText(e));
    }
  }
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.screen}>
        <StatusBar barStyle="dark-content" />
        <View style={s.brand}>
          <Text style={s.wordmark}>
            Buray<Text style={{ color: accent }}>.</Text>
          </Text>
          <Text style={s.meta}>Çalışan</Text>
        </View>
        <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            <Failure message={error} />
            {boot ? (
              error ? (
                <Button label="Yeniden bağlan" onPress={restore} />
              ) : (
                <ActivityIndicator color={accent} />
              )
            ) : user ? (
              <Workspace user={user} logout={logout} fail={expire} revision={rev} />
            ) : (
              <Login onLogin={setUser} />
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
const accent = '#355fdb';
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ffffff' },
  flex: { flex: 1 },
  brand: {
    paddingHorizontal: 22,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#eff1f5',
    borderBottomWidth: 1,
    borderColor: '#d5dce7',
  },
  wordmark: { fontSize: 28, fontWeight: '800', color: '#203458' },
  content: { padding: 18, paddingBottom: 42, gap: 12 },
  stack: { gap: 14 },
  card: {
    backgroundColor: 'white',
    padding: 19,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d9dfe9',
    gap: 11,
  },
  title: { color: '#203239', fontWeight: '700', fontSize: 22 },
  label: { fontSize: 15, fontWeight: '600', color: '#253958' },
  meta: { color: '#586a84', fontSize: 14 },
  body: { color: '#30404d', fontSize: 16, lineHeight: 23 },
  input: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#b7c3d4',
    color: '#203239',
    borderRadius: 8,
    minHeight: 46,
    paddingHorizontal: 12,
    fontSize: 16,
  },
  area: { height: 124, textAlignVertical: 'top', paddingTop: 12 },
  button: {
    backgroundColor: accent,
    minHeight: 46,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  buttonText: { color: 'white', fontWeight: '700', fontSize: 15 },
  secondary: { backgroundColor: '#eef1f7' },
  secondaryText: { color: '#30446b' },
  keyboardDone: { alignSelf: 'flex-end', paddingVertical: 12, paddingHorizontal: 20 },
  dim: { opacity: 0.55 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: '#b7c3d4',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 9,
  },
  activeChip: { backgroundColor: '#e2e8fa', borderColor: accent },
  chipText: { color: '#465c7a' },
  selectedText: { color: '#2d51c1', fontWeight: '700' },
  row: { borderTopWidth: 1, borderColor: '#d9dfe9', paddingVertical: 12, gap: 5 },
  status: {
    alignSelf: 'flex-start',
    color: '#165c4e',
    backgroundColor: '#dcf0e9',
    padding: 8,
    borderRadius: 6,
    fontWeight: '600',
  },
  awaitingReview: { color: '#824c07', backgroundColor: '#fff2d8' },
  error: { color: '#9d322d' },
});
