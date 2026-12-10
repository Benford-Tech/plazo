-- A parking's valet contract (10/12/2026, « il y a un contrat différent pour le service voiturier »): one contract in
-- force per service, versions numbered per service.
ALTER TABLE "operator_contract_templates" ADD COLUMN "handover" "Handover" NOT NULL DEFAULT 'shuttle';

DROP INDEX "operator_contract_templates_operatorId_version_key";
CREATE UNIQUE INDEX "operator_contract_templates_operatorId_handover_version_key" ON "operator_contract_templates"("operatorId", "handover", "version");

DROP INDEX "operator_contract_templates_one_in_force";
CREATE UNIQUE INDEX "operator_contract_templates_one_in_force" ON "operator_contract_templates"("operatorId", "handover") WHERE "retiredAt" IS NULL;
