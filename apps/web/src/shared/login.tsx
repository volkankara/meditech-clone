import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { BookOpen, ClipboardCheck, KeyRound, LogIn, Users } from 'lucide-react';
import { login, role, roleNames, type Role } from '@portal/contracts';
import { request } from './api';
import { Brand } from './layout';
import { Button, ErrorLine, Field } from './ui';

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
  return (
    <main className="login">
      <div className="login-aside">
        <Brand />
        <div>
          <span className="login-mark">
            <ClipboardCheck size={34} />
          </span>
          <h1>
            Kurumsal
            <br />
            çalışma alanı
          </h1>
          <ul>
            <li>
              <Users size={19} />
              İnsan kaynakları
            </li>
            <li>
              <BookOpen size={19} />
              Doküman yönetimi
            </li>
          </ul>
        </div>
        <p>Buray Demiryolu</p>
      </div>
      <section className="login-form">
        <div className="login-card">
          <span className="icon-tile teal">
            <KeyRound size={21} />
          </span>
          <h2>Oturum aç</h2>
          <p>Kurumsal hesabınızla çalışma alanınıza erişin.</p>
          <form onSubmit={form.handleSubmit((data) => action.mutate({ path: 'login', data }))}>
            <Field label="E-posta" error={form.formState.errors.email && 'Geçerli bir e-posta girin.'}>
              <input type="email" autoComplete="username" {...form.register('email')} />
            </Field>
            <Field label="Parola" error={form.formState.errors.password && 'Parolanızı girin.'}>
              <input type="password" autoComplete="current-password" {...form.register('password')} />
            </Field>
            <Button type="submit" disabled={action.isPending}>
              <LogIn size={17} />
              Oturum aç
            </Button>
          </form>
          <ErrorLine error={action.error} />
          {demo && (
            <div className="demo-login">
              <h3>Örnek çalışma alanı</h3>
              <p>Kurgusal kayıtları seçtiğiniz rolle inceleyin.</p>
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
          )}
        </div>
      </section>
    </main>
  );
}
