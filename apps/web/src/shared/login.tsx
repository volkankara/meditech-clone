import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { ArrowRight, BookOpen, FlaskConical, HardHat, KeyRound, LayoutGrid, Users } from 'lucide-react';
import { login, role, roleNames, type Role } from '@portal/contracts';
import { request } from './api';
import { Brand } from './layout';
import { Button, ErrorLine, Field } from './ui';

const modules = [
  { icon: Users, title: 'İnsan kaynakları', detail: 'İzin, puantaj ve görevlendirmeler' },
  { icon: HardHat, title: 'İş sağlığı ve güvenliği', detail: 'Ramak kala bildirimleri ve takibi' },
  { icon: BookOpen, title: 'Kalite ve dokümanlar', detail: 'Düzeltici faaliyetler ve belge arşivi' },
];

export function Login({ demo }: { demo: boolean }) {
  const [as, setAs] = useState<Role>('admin');
  const form = useForm<z.infer<typeof login>>({
    resolver: zodResolver(login),
    defaultValues: { email: '', password: '' },
  });
  const action = useMutation({
    mutationFn: ({ path, data }: { path: string; data: unknown }) =>
      request('/auth/' + path, z.null(), { method: 'POST', body: JSON.stringify(data) }),
    onSuccess: () => window.location.reload(),
  });
  const { email, password } = form.formState.errors;
  return (
    <div className="login">
      <header className="login-header">
        <div className="login-header-inner">
          <Brand />
          {demo && (
            <span className="login-environment">
              <FlaskConical size={15} aria-hidden="true" />
              Demo ortamı
            </span>
          )}
        </div>
      </header>
      <main className="login-content">
        <section className="login-card" aria-labelledby="login-title">
          <div className="login-account">
            <span className="login-key">
              <KeyRound size={21} aria-hidden="true" />
            </span>
            <h1 id="login-title">Oturum aç</h1>
            <p>Kurumsal e-posta adresinizi ve parolanızı girin.</p>
            <form
              noValidate
              onSubmit={form.handleSubmit((data) => action.mutate({ path: 'login', data }))}
            >
              <Field label="E-posta" controlId="login-email" error={email && 'Geçerli bir e-posta girin.'}>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={!!email}
                  aria-describedby={email && 'login-email-error'}
                  {...form.register('email')}
                />
              </Field>
              <Field label="Parola" controlId="login-password" error={password && 'Parolanızı girin.'}>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  aria-invalid={!!password}
                  aria-describedby={password && 'login-password-error'}
                  {...form.register('password')}
                />
              </Field>
              {action.variables?.path === 'login' && <ErrorLine error={action.error} />}
              <Button type="submit" disabled={action.isPending}>
                Oturum aç <ArrowRight size={17} aria-hidden="true" />
              </Button>
            </form>
          </div>
          {demo && (
            <section className="login-demo" aria-labelledby="login-demo-title">
              <h2 id="login-demo-title">Örnek çalışma alanı</h2>
              <p>Kurgusal kayıtları seçtiğiniz rolle inceleyin.</p>
              <div className="login-demo-actions">
                <Field label="Örnek rol">
                  <select value={as} onChange={(e) => setAs(role.parse(e.target.value))}>
                    {Object.entries(roleNames).map(([key, text]) => (
                      <option value={key} key={key}>
                        {text}
                      </option>
                    ))}
                  </select>
                </Field>
                <Button
                  tone="outline"
                  disabled={action.isPending}
                  onClick={() => action.mutate({ path: 'demo', data: { role: as } })}
                >
                  Örnek alana gir
                </Button>
              </div>
              {action.variables?.path === 'demo' && <ErrorLine error={action.error} />}
            </section>
          )}
        </section>
        <section className="login-intro" aria-labelledby="login-intro-title">
          <p className="login-eyebrow">
            <LayoutGrid size={15} aria-hidden="true" />
            Çalışan portalı
          </p>
          <h2 id="login-intro-title">Kurumsal çalışma alanı</h2>
          <p className="login-intro-text">Günlük işlerinizi ve ekibinizin kayıtlarını tek yerden takip edin.</p>
          <ul className="login-modules">
            {modules.map(({ icon: Icon, title, detail }) => (
              <li key={title}>
                <span className="login-module-icon">
                  <Icon size={19} aria-hidden="true" />
                </span>
                <div>
                  <strong>{title}</strong>
                  <small>{detail}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
