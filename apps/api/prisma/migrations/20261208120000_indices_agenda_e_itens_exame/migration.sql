-- CreateIndex
CREATE INDEX "agendamentos_clinica_id_data_hora_idx" ON "agendamentos"("clinica_id", "data_hora");

-- CreateIndex
CREATE INDEX "agendamentos_clinica_id_nutricionista_id_data_hora_idx" ON "agendamentos"("clinica_id", "nutricionista_id", "data_hora");

-- CreateIndex
CREATE INDEX "solicitacoes_exames_itens_solicitacao_id_idx" ON "solicitacoes_exames_itens"("solicitacao_id");

-- CreateIndex
CREATE INDEX "solicitacoes_exames_itens_exame_base_id_idx" ON "solicitacoes_exames_itens"("exame_base_id");
