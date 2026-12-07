import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { PatternFormat } from 'react-number-format';
import { HugeiconsIcon } from '@hugeicons/react';
import { PlusSignIcon, PencilEdit01Icon, Delete02Icon } from '@hugeicons/core-free-icons';
import {
  listarUsuarios,
  criarUsuario,
  editarUsuario,
  excluirUsuario,
} from '@/services/usuario';
import { mensagemErroApi } from '@/services/api';
import { cpfSchema, type CreateUsuarioInput } from '@nutricao/shared';
import { useAuthStore } from '@/stores/authStore';
import { perfisConcedidosPor, podeEditarUsuario, podeExcluirUsuario } from './permissoesUsuarios';
import styles from '../ConfigPage.module.scss';

/** Valida o CPF com o mesmo contrato do backend (obrigatório, 11 dígitos e dígitos verificadores). */
function validarCpf(valor: string | undefined): true | string {
  const resultado = cpfSchema.safeParse(valor ?? '');
  return resultado.success || resultado.error.issues[0].message;
}

const perfilLabels: Record<string, { label: string; className: string }> = {
  ADMIN: { label: 'Administrador', className: styles.admin },
  NUTRICIONISTA: { label: 'Nutricionista', className: styles.nutri },
  SECRETARIA: { label: 'Secretária', className: styles.secretaria },
};

export function UsuariosConfig() {
  const [formAberto, setFormAberto] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const perfilLogado = useAuthStore((s) => s.user?.perfil);
  const perfisPermitidos = perfisConcedidosPor(perfilLogado);

  const { data: usuarios = [] } = useQuery({
    queryKey: ['usuarios-config'],
    queryFn: () => listarUsuarios(),
  });

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors },
  } = useForm<CreateUsuarioInput>();

  const mutation = useMutation({
    mutationFn: async (data: CreateUsuarioInput) => {
      if (editandoId) return editarUsuario(editandoId, data);
      return criarUsuario(data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['usuarios-config'] });
      fecharForm();
    },
  });

  const excluirMutation = useMutation({
    mutationFn: (id: string) => excluirUsuario(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['usuarios-config'] });
    },
  });

  function fecharForm() {
    setFormAberto(false);
    setEditandoId(null);
    mutation.reset();
    reset({
      nome: '',
      email: '',
      cpf: '',
      senha: '',
      perfil: perfisPermitidos.includes('NUTRICIONISTA') ? 'NUTRICIONISTA' : perfisPermitidos[0],
      crn: '',
    });
  }

  function editar(user: any) {
    setEditandoId(user.id);
    reset({ nome: user.nome, email: user.email, senha: '', perfil: user.perfil, crn: user.crn || '' });
    setFormAberto(true);
  }

  return (
    <div>
      <div className={styles.header}>
        <h3>Usuários</h3>
        <button className={styles.addBtn} onClick={() => { fecharForm(); setFormAberto(true); }}>
          <HugeiconsIcon icon={PlusSignIcon} size={16} strokeWidth={2} /> Novo Usuário
        </button>
      </div>

      {formAberto && (
        <div className={styles.formCard}>
          <form onSubmit={handleSubmit((data) => mutation.mutate(data))}>
            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label>Nome</label>
                <input {...register('nome')} placeholder="Nome completo" />
              </div>
              <div className={styles.field}>
                <label>E-mail</label>
                <input type="email" {...register('email')} />
              </div>
              {!editandoId && (
                <div className={styles.field}>
                  <label htmlFor="usuario-cpf">CPF</label>
                  <Controller
                    control={control}
                    name="cpf"
                    rules={{ validate: (valor) => (editandoId ? true : validarCpf(valor)) }}
                    render={({ field }) => (
                      <PatternFormat
                        id="usuario-cpf"
                        inputMode="numeric"
                        value={field.value || ''}
                        onValueChange={(values) => field.onChange(values.value)}
                        onBlur={field.onBlur}
                        placeholder="000.000.000-00"
                        format="###.###.###-##"
                      />
                    )}
                  />
                  {errors.cpf?.message && <span className={styles.fieldError}>{errors.cpf.message}</span>}
                </div>
              )}
              <div className={styles.field}>
                <label>Senha {editandoId && '(deixe vazio para manter)'}</label>
                <input type="password" {...register('senha')} placeholder={editandoId ? '••••••' : 'Mínimo 6 caracteres'} />
              </div>
              <div className={styles.field}>
                <label>Perfil</label>
                <select {...register('perfil')}>
                  {perfisPermitidos.map((perfil) => (
                    <option key={perfil} value={perfil}>{perfilLabels[perfil].label}</option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label>CRN (opcional)</label>
                <input {...register('crn')} placeholder="Ex: CRN-3 12345/P" maxLength={30} />
              </div>
            </div>
            {mutation.isError && (
              <p className={styles.fieldError} role="alert">
                {mensagemErroApi(mutation.error, 'Erro ao salvar usuário')}
              </p>
            )}
            <div className={styles.formActions}>
              <button type="button" className={styles.cancelBtn} onClick={fecharForm}>Cancelar</button>
              <button type="submit" className={styles.submitBtn} disabled={mutation.isPending}>
                {mutation.isPending ? 'Salvando...' : editandoId ? 'Salvar' : 'Cadastrar'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className={styles.container}>
        {usuarios.length === 0 ? (
          <div className={styles.empty}>Nenhum usuário cadastrado.</div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr><th>Nome</th><th>E-mail</th><th>CRN</th><th>Perfil</th><th>Ações</th></tr>
            </thead>
            <tbody>
              {usuarios.map((u: any) => (
                <tr key={u.id}>
                  <td data-label="Nome">{u.nome}</td>
                  <td data-label="E-mail">{u.email}</td>
                  <td data-label="CRN">{u.crn || '—'}</td>
                  <td data-label="Perfil">
                    <span className={`${styles.badge} ${perfilLabels[u.perfil]?.className || ''}`}>
                      {perfilLabels[u.perfil]?.label || u.perfil}
                    </span>
                  </td>
                  <td data-label="Ações">
                    <div className={styles.actions}>
                      {podeEditarUsuario(perfilLogado, u.perfil) && (
                        <button className={styles.actionBtn} onClick={() => editar(u)}><HugeiconsIcon icon={PencilEdit01Icon} size={16} strokeWidth={2} /></button>
                      )}
                      {podeExcluirUsuario(perfilLogado) && (
                        <button className={`${styles.actionBtn} ${styles.danger}`}
                          onClick={() => { if (confirm('Excluir usuário?')) excluirMutation.mutate(u.id); }}>
                          <HugeiconsIcon icon={Delete02Icon} size={16} strokeWidth={2} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
