import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Navigate } from 'react-router-dom';
import { loginSchema, type LoginInput } from '@nutricao/shared';
import { mensagemErroApi } from '@/services/mensagemErroApi';
import { useBackofficeAuthStore } from '@/stores/backofficeAuthStore';
import { useLoginOperador } from '../hooks/useSessaoOperador';
import styles from './BackofficeLoginPage.module.scss';

export function BackofficeLoginPage() {
  const logado = useBackofficeAuthStore((s) => s.accessToken !== null);
  const { mutate: entrar, isPending, error } = useLoginOperador();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });

  if (logado) return <Navigate to="/backoffice" replace />;

  return (
    <main className={styles.container}>
      <div className={styles.card}>
        <h1 className={styles.title}>Painel da plataforma</h1>
        <p className={styles.subtitle}>Acesso restrito aos operadores</p>

        <form className={styles.form} onSubmit={handleSubmit((dados) => entrar(dados))} noValidate>
          {error && (
            <div className={styles.apiError} role="alert">
              {mensagemErroApi(error, 'Não foi possível entrar. Tente novamente.')}
            </div>
          )}

          <div className={styles.field}>
            <label htmlFor="email">E-mail</label>
            <input id="email" type="email" autoComplete="username" {...register('email')} />
            {errors.email && <span className={styles.error}>{errors.email.message}</span>}
          </div>

          <div className={styles.field}>
            <label htmlFor="senha">Senha</label>
            <input id="senha" type="password" autoComplete="current-password" {...register('senha')} />
            {errors.senha && <span className={styles.error}>{errors.senha.message}</span>}
          </div>

          <button type="submit" className={styles.submitBtn} disabled={isPending}>
            {isPending ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
      </div>
    </main>
  );
}
