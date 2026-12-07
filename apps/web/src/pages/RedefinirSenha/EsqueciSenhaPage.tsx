import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { verifyEmailSchema, type VerifyEmailInput } from "@nutricao/shared";
import styles from "./RedefinirSenha.module.scss";
import { esqueciSenha } from "@/services/usuario";
import { mensagemErroApi } from "@/services/api";

export function EsqueciSenhaPage() {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<VerifyEmailInput>({
    resolver: zodResolver(verifyEmailSchema),
  });

  const solicitacao = useMutation({ mutationFn: (dados: VerifyEmailInput) => esqueciSenha(dados.email) });

  return (
    <div className={styles.container}>
      <div className={styles.card}>
        <h1 className={styles.title}>NutriSaaS</h1>
        <p className={styles.subtitle}>
          O link de redefinição de senha será enviado para o e-mail informado.
        </p>

        {solicitacao.isSuccess ? (
          <div className={styles.form}>
            {/* Mesma mensagem exista ou não a conta: não revela e-mails cadastrados. */}
            <p className={styles.sucesso}>
              {solicitacao.data || "Se houver uma conta com este e-mail, enviaremos um link para redefinir a senha."}
            </p>
            <p className={styles.cadastroLink}>
              <Link to="/login">Voltar para o login</Link>
            </p>
          </div>
        ) : (
          <form className={styles.form} onSubmit={handleSubmit((dados) => solicitacao.mutate(dados))}>
            {solicitacao.isError && (
              <p className={styles.apiError}>
                {mensagemErroApi(solicitacao.error, "Não foi possível enviar o link. Tente novamente.")}
              </p>
            )}
            <div className={styles.field}>
              <label htmlFor="email">E-mail</label>
              <input
                id="email"
                type="email"
                placeholder="seu@email.com"
                {...register("email")}
              />
              {errors.email && (
                <span className={styles.error}>{errors.email.message}</span>
              )}
            </div>

            <button type="submit" className={styles.submitBtn} disabled={solicitacao.isPending}>
              {solicitacao.isPending ? "Enviando..." : "Enviar link de redefinição"}
            </button>

            <p className={styles.cadastroLink}>
              Ja sabe sua senha? <Link to="/login">Clique aqui</Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
