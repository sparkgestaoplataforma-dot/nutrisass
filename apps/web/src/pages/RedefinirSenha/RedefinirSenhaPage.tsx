import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import {
  changePasswordSchema,
  type ChangePasswordInput,
} from "@nutricao/shared";
import styles from "./RedefinirSenha.module.scss";
import { redefinirSenha } from "@/services/usuario";
import { mensagemErroApi } from "@/services/api";

/** Página aberta pelo link enviado por e-mail (`/redefinir-senha/:token`, uso único). */
export function RedefinirSenhaPage() {
  const { token = "" } = useParams<{ token: string }>();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
  });

  const alteracao = useMutation({
    mutationFn: (dados: ChangePasswordInput) => redefinirSenha(token, dados.novaSenha),
  });

  return (
    <div className={styles.container}>
      <div className={styles.card}>
        <h1 className={styles.title}>NutriSaaS</h1>
        <p className={styles.subtitle}>Altere sua senha.</p>

        {alteracao.isSuccess ? (
          <div className={styles.form}>
            <p className={styles.sucesso}>Senha alterada com sucesso.</p>
            <p className={styles.cadastroLink}>
              <Link to="/login">Entrar com a nova senha</Link>
            </p>
          </div>
        ) : (
          <form className={styles.form} onSubmit={handleSubmit((dados) => alteracao.mutate(dados))}>
            {alteracao.isError && (
              <p className={styles.apiError}>
                {mensagemErroApi(alteracao.error, "Não foi possível alterar a senha.")}{" "}
                <Link to="/esqueci-senha">Solicitar um novo link</Link>
              </p>
            )}
            <div className={styles.field}>
              <label htmlFor="password">Nova senha</label>
              <input
                id="password"
                type="password"
                placeholder="Digite sua nova senha"
                autoComplete="new-password"
                {...register("novaSenha")}
              />
              {errors.novaSenha && (
                <span className={styles.error}>{errors.novaSenha.message}</span>
              )}
            </div>

            <button type="submit" className={styles.submitBtn} disabled={alteracao.isPending}>
              {alteracao.isPending ? "Salvando..." : "Alterar senha"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
