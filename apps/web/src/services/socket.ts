import { io, Socket } from "socket.io-client";
import { useAuthStore } from "@/stores/authStore";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3333";

export const socket: Socket = io(API_URL, {
  autoConnect: false,
  auth: {
    token: useAuthStore.getState().accessToken ?? "",
  },
});

/** O socket entra nas salas da clínica ativa: só conecta com clínica selecionada. */
function tokenDaClinicaAtiva(): string | null {
  const { accessToken, user } = useAuthStore.getState();
  return accessToken && user ? accessToken : null;
}

export function connectSocket(): void {
  const token = tokenDaClinicaAtiva();
  if (!token) return;

  socket.auth = { token };

  if (!socket.connected) {
    socket.connect();
  }
}

export function disconnectSocket(): void {
  if (socket.connected) {
    socket.disconnect();
  }
}

// Reconecta quando o token ou a clínica ativa mudam; desconecta sem clínica (seleção/logout).
useAuthStore.subscribe((state, prevState) => {
  const naClinica = Boolean(state.accessToken && state.user);
  const estavaNaClinica = Boolean(prevState.accessToken && prevState.user);

  if (!naClinica) {
    if (estavaNaClinica || socket.connected) socket.disconnect();
    return;
  }

  const contextoMudou =
    !estavaNaClinica ||
    state.accessToken !== prevState.accessToken ||
    state.user?.clinicaId !== prevState.user?.clinicaId;

  if (contextoMudou) {
    socket.auth = { token: state.accessToken };
    if (socket.connected) {
      socket.disconnect().connect();
    } else {
      socket.connect();
    }
  }
});
