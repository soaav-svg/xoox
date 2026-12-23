# ربطُ الوحداتِ بالمجالاتِ والاختباراتِ والديونِ والمتطلّبات — مولَّدٌ لا يُحرَّرُ يدويّاً (‏`WL-744`)

> مولَّدٌ بـ`node scripts/link-modules.mjs --markdown`، ويُسقِطُه `tests/tooling/link-modules.test.mjs` إن قدُم.
> **البلوغُ البنيويُّ وحدَه مقيس.** التركيبُ الفعليّ والتشغيلُ المثبتُ والإنتاجُ المثبتُ غيرُ مقيسةٍ هنا؛ وفئةُ
> «Production runtime proven» فارغةٌ بالتعريف (‏`RISK-0054 = NO-GO`). لا يُقرأُ من هذا الجدولِ «يعملُ في الإنتاج».

## الأعدادُ لكلِّ فئة

| الفئة | الوحدات |
| --- | --- |
| `production-runtime-proven` | 0 |
| `production-integration-unproven` | 50 |
| `structural-reachability-only` | 109 |
| `operator-tooling` | 19 |
| `test-harness-drills` | 33 |
| `bootstrap-config` | 13 |
| `generator` | 5 |
| `guard-only` | 8 |
| `unreachable-unclassified` | 30 |

## الوحدات

| الوحدة | المجال | الصنف | الفئة | المدخل | اختباراتُ تكامل | اختباراتٌ تبلغُها | المتطلّبات | الديون (‏مفتوحة) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `src/api/gateway.mjs` | api | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M10.01 M11.04 M4.05 M9.01 M9.02 M9.03 | LIVE-90 |
| `src/api/index.mjs` | api | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M9.02 | — |
| `src/api/pop-canonical.mjs` | api | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | — | — |
| `src/api/pop-client.mjs` | api | dev-tool | operator-tooling | `scripts/serve-state.mjs` | 0 | 2 | — | — |
| `src/api/rate-limiter.mjs` | api | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M9.02 | — |
| `src/api/session-store.mjs` | api | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M11.04 M9.02 M9.04 | — |
| `src/audit-viewer/audit-log-viewer.mjs` | audit-viewer | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M2.06 M9.01 M9.02 M9.03 M9.04 M9.05 M9.06 M9.07 | — |
| `src/audit-viewer/index.mjs` | audit-viewer | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M9.07 | — |
| `src/authn/factor-secrets-credential-dir.mjs` | authn | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 2 | — | LIVE-80 |
| `src/authn/index.mjs` | authn | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 31 | M9.04 | — |
| `src/authn/king-auth.mjs` | authn | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 40 | M11.05 M9.03 M9.04 | — |
| `src/chaos/contract.mjs` | chaos | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 2 | M10.09 | — |
| `src/chaos/deviation.mjs` | chaos | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 2 | M10.09 | — |
| `src/chaos/errors.mjs` | chaos | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 2 | M10.09 | — |
| `src/chaos/experiment-plan.mjs` | chaos | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 2 | M10.09 | — |
| `src/chaos/index.mjs` | chaos | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 2 | M10.09 | — |
| `src/chaos/judgement.mjs` | chaos | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 2 | M10.09 | — |
| `src/console/index.mjs` | console | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 30 | M9.03 | — |
| `src/console/royal-console.mjs` | console | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 41 | M9.02 M9.03 M9.04 | LIVE-90 |
| `src/console/sovereign-writer.mjs` | console | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 30 | M9.03 | LIVE-90 |
| `src/constitution/amendment-path.mjs` | constitution | unmounted | unreachable-unclassified | — | 0 | 2 | M8.01 | — |
| `src/constitution/constitution.mjs` | constitution | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 46 | M3.05 M8.01 | — |
| `src/constitution/index.mjs` | constitution | export-barrel | unreachable-unclassified | — | 0 | 0 | M8.01 | — |
| `src/core/composition-root.mjs` | core | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 22 | — | — |
| `src/core/execution-kernel.mjs` | core | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 21 | M2.08 M4.05 M5.01 | — |
| `src/core/index.mjs` | core | export-barrel | unreachable-unclassified | — | 0 | 3 | — | — |
| `src/cost-capacity/cost-capacity.mjs` | cost-capacity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 45 | M10.01 M10.02 M10.03 M10.04 | — |
| `src/cost-capacity/deviation.mjs` | cost-capacity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 45 | M10.02 M10.03 | — |
| `src/cost-capacity/errors.mjs` | cost-capacity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 45 | M10.04 | — |
| `src/cost-capacity/index.mjs` | cost-capacity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 43 | M10.04 | — |
| `src/cost-capacity/pricing.mjs` | cost-capacity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 45 | — | — |
| `src/crisis/crisis-room.mjs` | crisis | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M9.03 M9.04 M9.05 M9.06 | — |
| `src/crisis/index.mjs` | crisis | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M9.06 | — |
| `src/data/access-gate.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 35 | M7.02 M7.03 M7.04 M7.05 | — |
| `src/data/approvals.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 32 | M7.01 | — |
| `src/data/classification.mjs` | data | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 116 | M7.01 M7.02 M7.03 | — |
| `src/data/data-catalog.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 34 | M3.05 M7.01 M7.02 M7.04 | — |
| `src/data/encryption.mjs` | data | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 87 | M7.01 M7.02 M7.03 M7.06 | — |
| `src/data/erasure-ledger.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 32 | M3.05 M3.08 M7.06 | — |
| `src/data/index.mjs` | data | export-barrel | unreachable-unclassified | — | 0 | 8 | — | — |
| `src/data/lineage.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 34 | M3.05 M7.01 M7.02 M7.04 M7.06 | — |
| `src/data/memory-limits.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 34 | M7.01 M7.02 M7.04 M7.05 M7.06 | — |
| `src/data/memory-store.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 34 | M3.05 M3.06 M3.08 M7.01 M7.02 M7.03 M7.04 M7.05 M7.06 | — |
| `src/data/purge-authority.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 34 | — | — |
| `src/data/retention-cycle.mjs` | data | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 34 | M11.06 M3.05 M3.08 M7.05 M7.06 | — |
| `src/deployment/contract.mjs` | deployment | operator-tool | operator-tooling | `scripts/deploy.mjs` | 0 | 2 | M10.06 | — |
| `src/deployment/errors.mjs` | deployment | operator-tool | operator-tooling | `scripts/deploy.mjs` | 0 | 2 | M10.06 | — |
| `src/deployment/index.mjs` | deployment | operator-tool | operator-tooling | `scripts/deploy.mjs` | 0 | 2 | M10.06 | — |
| `src/deployment/plan.mjs` | deployment | operator-tool | operator-tooling | `scripts/deploy.mjs` | 0 | 2 | M10.06 | — |
| `src/deployment/releases.mjs` | deployment | operator-tool | operator-tooling | `scripts/deploy.mjs` | 0 | 2 | M10.06 | — |
| `src/deployment/rollout.mjs` | deployment | operator-tool | operator-tooling | `scripts/deploy.mjs` | 0 | 2 | M10.02 M10.06 | — |
| `src/door/production-door.mjs` | door | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 1 | — | LIVE-79 |
| `src/egress/attempt-facts.mjs` | egress | guard-only | guard-only | `scripts/guard-inference.mjs` | 0 | 14 | — | LIVE-81 |
| `src/egress/egress-gate.mjs` | egress | guard-only | guard-only | `scripts/guard-inference.mjs` | 0 | 30 | M6.04 M6.05 | LIVE-90 |
| `src/egress/https-transport.mjs` | egress | unmounted | unreachable-unclassified | — | 0 | 11 | M6.05 | LIVE-81 EGRESS-R8 LIVE-89 |
| `src/egress/index.mjs` | egress | export-barrel | unreachable-unclassified | — | 0 | 0 | — | EGRESS-R8 |
| `src/emergency/contract.mjs` | emergency | drill-exercise | test-harness-drills | `scripts/emergency-drill.mjs` | 0 | 1 | M11.07 | — |
| `src/emergency/errors.mjs` | emergency | drill-exercise | test-harness-drills | `scripts/emergency-drill.mjs` | 0 | 1 | M11.07 | — |
| `src/emergency/index.mjs` | emergency | drill-exercise | test-harness-drills | `scripts/emergency-drill.mjs` | 0 | 1 | M11.07 | — |
| `src/emergency/judgement.mjs` | emergency | drill-exercise | test-harness-drills | `scripts/emergency-drill.mjs` | 0 | 1 | M11.07 | — |
| `src/emergency/phase-plan.mjs` | emergency | drill-exercise | test-harness-drills | `scripts/emergency-drill.mjs` | 0 | 1 | M11.07 | — |
| `src/environment/contract.mjs` | environment | bootstrap-validation | bootstrap-config | `scripts/bootstrap.mjs` | 0 | 4 | M10.05 | — |
| `src/environment/environment.mjs` | environment | bootstrap-validation | bootstrap-config | `scripts/bootstrap.mjs` | 0 | 2 | M10.01 M10.04 M10.05 | — |
| `src/environment/errors.mjs` | environment | bootstrap-validation | bootstrap-config | `scripts/bootstrap.mjs` | 0 | 4 | M10.05 | — |
| `src/environment/index.mjs` | environment | bootstrap-validation | bootstrap-config | `scripts/bootstrap.mjs` | 0 | 2 | M10.05 | — |
| `src/environment/ledger-chain.mjs` | environment | bootstrap-validation | bootstrap-config | `scripts/bootstrap.mjs` | 0 | 3 | M10.05 | — |
| `src/environment/plan.mjs` | environment | bootstrap-validation | bootstrap-config | `scripts/bootstrap.mjs` | 0 | 2 | M10.05 | — |
| `src/environment/probes.mjs` | environment | bootstrap-validation | bootstrap-config | `scripts/bootstrap.mjs` | 0 | 2 | M10.05 | — |
| `src/environment/spawn-surface.mjs` | environment | guard-only | guard-only | `scripts/guard-environment.mjs` | 0 | 1 | M10.05 | — |
| `src/environment/tool-readiness.mjs` | environment | bootstrap-validation | bootstrap-config | `scripts/bootstrap.mjs` | 0 | 3 | M10.05 | — |
| `src/events/contracts.mjs` | events | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M7.07 | — |
| `src/events/event-bus.mjs` | events | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M7.07 | — |
| `src/events/index.mjs` | events | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M7.07 | — |
| `src/execution/budget-errors.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 7 | — | — |
| `src/execution/budget.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 7 | M4.07 M5.06 | — |
| `src/execution/db-recovery.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 6 | — | — |
| `src/execution/handlers.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 8 | — | — |
| `src/execution/handlers/test-failure.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 8 | — | — |
| `src/execution/handlers/test-hang.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 8 | — | — |
| `src/execution/handlers/test-memory-hog.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 8 | — | — |
| `src/execution/handlers/test-success.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 8 | — | — |
| `src/execution/isolation.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 9 | M6.04 | — |
| `src/execution/lifecycle.mjs` | execution | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 34 | M4.05 M5.01 M5.04 | — |
| `src/execution/limits.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 7 | M5.05 | — |
| `src/execution/pending-results.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 6 | — | — |
| `src/execution/queue.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 12 | M2.08 M3.08 M4.05 M5.02 M5.03 M5.04 M5.07 M5.08 M5.09 | — |
| `src/execution/reaper.mjs` | execution | operator-tool | operator-tooling | `scripts/scheduler.mjs` | 0 | 1 | — | — |
| `src/execution/worker-registry.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 3 | — | — |
| `src/execution/worker.mjs` | execution | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 6 | M2.08 M4.07 M5.05 M5.06 M5.07 M5.08 | — |
| `src/federation/delegation.mjs` | federation | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.05 M8.07 M8.08 | — |
| `src/federation/index.mjs` | federation | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.07 M8.08 | — |
| `src/federation/sovereignty.mjs` | federation | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.07 M8.08 | — |
| `src/fence/db-fence.mjs` | fence | production-runtime | production-integration-unproven | `scripts/fence-sovereign-reaper.mjs` | 19 | 19 | — | — |
| `src/fence/effects.mjs` | fence | drill-exercise | test-harness-drills | `scripts/fence-lab.mjs` | 0 | 3 | — | LIVE-83 |
| `src/fence/halt-integrity.mjs` | fence | production-runtime | production-integration-unproven | `scripts/fence-sovereign-reaper.mjs` | 19 | 20 | — | — |
| `src/governance/index.mjs` | governance | export-barrel | unreachable-unclassified | — | 0 | 3 | — | — |
| `src/governance/law-system.mjs` | governance | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 47 | M3.05 M8.02 M8.03 | — |
| `src/governance/quarantine.mjs` | governance | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 98 | M6.04 M6.09 | — |
| `src/identity/agent-registry.mjs` | identity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 47 | M3.05 M6.01 M6.02 M6.03 M6.09 | — |
| `src/identity/capability-catalog.mjs` | identity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 48 | M6.03 | — |
| `src/identity/capability-grant-store.mjs` | identity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 17 | M11.06 | — |
| `src/identity/capability-grants.mjs` | identity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M6.02 M6.03 | — |
| `src/identity/identity-gate.mjs` | identity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M6.01 | — |
| `src/identity/incident-register.mjs` | identity | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 101 | M6.03 M6.09 | — |
| `src/identity/index.mjs` | identity | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 22 | — | — |
| `src/incident-response/alerts.mjs` | incident-response | drill-exercise | test-harness-drills | `scripts/incident-drill.mjs` | 0 | 4 | M10.02 | — |
| `src/incident-response/errors.mjs` | incident-response | drill-exercise | test-harness-drills | `scripts/incident-drill.mjs` | 0 | 4 | M10.03 | — |
| `src/incident-response/incident-response.mjs` | incident-response | drill-exercise | test-harness-drills | `scripts/incident-drill.mjs` | 0 | 4 | M10.02 M10.03 M9.05 M9.06 | — |
| `src/incident-response/index.mjs` | incident-response | drill-exercise | test-harness-drills | `scripts/incident-drill.mjs` | 0 | 4 | M10.03 | — |
| `src/incident-response/notifier.mjs` | incident-response | drill-exercise | test-harness-drills | `scripts/incident-drill.mjs` | 0 | 4 | — | — |
| `src/incident-response/review.mjs` | incident-response | drill-exercise | test-harness-drills | `scripts/incident-drill.mjs` | 0 | 4 | — | — |
| `src/incident-response/rotation.mjs` | incident-response | drill-exercise | test-harness-drills | `scripts/incident-drill.mjs` | 0 | 4 | M9.06 | — |
| `src/inference/adapters/contract.mjs` | inference | guard-only | guard-only | `scripts/guard-inference.mjs` | 0 | 19 | M6.05 | — |
| `src/inference/adapters/deterministic.mjs` | inference | guard-only | guard-only | `scripts/guard-inference.mjs` | 0 | 16 | — | — |
| `src/inference/adapters/https.mjs` | inference | guard-only | guard-only | `scripts/guard-inference.mjs` | 0 | 6 | M6.05 | LIVE-81 LIVE-90 |
| `src/inference/budget-store.mjs` | inference | unmounted | unreachable-unclassified | — | 0 | 17 | — | — |
| `src/inference/index.mjs` | inference | export-barrel | unreachable-unclassified | — | 0 | 0 | — | — |
| `src/inference/inference-gate.mjs` | inference | unmounted | unreachable-unclassified | — | 0 | 19 | M6.07 | LIVE-90 |
| `src/inference/providers.mjs` | inference | guard-only | guard-only | `scripts/guard-inference.mjs` | 0 | 3 | — | — |
| `src/inference/quota.mjs` | inference | guard-only | guard-only | `scripts/guard-inference.mjs` | 0 | 19 | — | — |
| `src/institutions/budget-gate.mjs` | institutions | unmounted | unreachable-unclassified | — | 0 | 1 | — | — |
| `src/institutions/executors.mjs` | institutions | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.05 | — |
| `src/institutions/index.mjs` | institutions | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.05 M8.06 | — |
| `src/institutions/institutions.mjs` | institutions | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.05 | — |
| `src/institutions/mandate.mjs` | institutions | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.05 M8.06 M8.07 M8.08 | — |
| `src/institutions/operations.mjs` | institutions | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.05 M8.06 | — |
| `src/judiciary/court.mjs` | judiciary | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.03 M8.04 | — |
| `src/judiciary/executors.mjs` | judiciary | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.03 | — |
| `src/judiciary/index.mjs` | judiciary | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.03 | — |
| `src/judiciary/interests.mjs` | judiciary | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.03 M8.04 | — |
| `src/judiciary/judiciary.mjs` | judiciary | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M8.03 M8.04 | — |
| `src/knowledge/experiment-ledger.mjs` | knowledge | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 49 | M6.08 M7.08 | — |
| `src/knowledge/index.mjs` | knowledge | export-barrel | unreachable-unclassified | — | 0 | 1 | M7.08 | — |
| `src/legislation/conflict-engine.mjs` | legislation | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 44 | M8.02 | — |
| `src/legislation/index.mjs` | legislation | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 44 | M8.02 | — |
| `src/legislation/legislation.mjs` | legislation | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 44 | M8.02 | — |
| `src/legislation/legislature.mjs` | legislation | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 44 | M8.02 | — |
| `src/lib/snapshot.mjs` | lib | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 91 | M2.11 | — |
| `src/models/evaluation.mjs` | models | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 49 | M6.08 M7.08 | — |
| `src/models/index.mjs` | models | export-barrel | unreachable-unclassified | — | 0 | 1 | — | — |
| `src/models/model-registry.mjs` | models | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 48 | M3.05 M3.06 M6.06 M6.09 M7.08 | — |
| `src/models/rollback.mjs` | models | operator-tool | operator-tooling | `scripts/rollback-model.mjs` | 0 | 2 | M6.08 | — |
| `src/models/weight-store.mjs` | models | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 48 | M6.06 | — |
| `src/notifications/channels/email.mjs` | notifications | unmounted | unreachable-unclassified | — | 0 | 8 | M11.05 | LIVE-90 |
| `src/notifications/channels/telegram-bot.mjs` | notifications | unmounted | unreachable-unclassified | — | 0 | 7 | — | LIVE-81 LIVE-90 |
| `src/notifications/dispatcher.mjs` | notifications | unmounted | unreachable-unclassified | — | 0 | 11 | — | LIVE-90 |
| `src/notifications/errors.mjs` | notifications | unmounted | unreachable-unclassified | — | 0 | 11 | — | — |
| `src/notifications/incident-sender.mjs` | notifications | unmounted | unreachable-unclassified | — | 0 | 4 | — | LIVE-81 |
| `src/notifications/index.mjs` | notifications | export-barrel | unreachable-unclassified | — | 0 | 3 | — | — |
| `src/observability/index.mjs` | observability | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M9.01 | — |
| `src/observability/monitor-agent.mjs` | observability | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M10.01 M9.01 | — |
| `src/observability/read-only-view.mjs` | observability | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M9.01 | — |
| `src/operations/index.mjs` | operations | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M9.05 | — |
| `src/operations/operations-center.mjs` | operations | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M9.01 M9.02 M9.03 M9.04 M9.05 M9.06 M9.07 | — |
| `src/owner-identity/errors.mjs` | owner-identity | unmounted | unreachable-unclassified | — | 0 | 3 | — | — |
| `src/owner-identity/index.mjs` | owner-identity | export-barrel | unreachable-unclassified | — | 0 | 1 | — | — |
| `src/owner-identity/owner-device.mjs` | owner-identity | unmounted | unreachable-unclassified | — | 0 | 1 | — | — |
| `src/owner-identity/owner-identity.mjs` | owner-identity | unmounted | unreachable-unclassified | — | 0 | 3 | — | — |
| `src/persistence/catalog.mjs` | persistence | bootstrap-validation | bootstrap-config | `scripts/verify-data-preservation.mjs` | 0 | 52 | — | — |
| `src/persistence/composition.mjs` | persistence | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M10.01 M10.02 M10.04 M11.04 M3.05 M3.06 M4.05 M6.06 M6.07 M6.09 M7.01 M7.02 M7.03 M7.04 M7.05 M7.06 M7.07 M8.02 M8.03 M8.04 M8.05 M8.06 M8.07 M8.08 M8.09 M9.01 M9.02 M9.03 M9.04 M9.05 M9.06 M9.07 | — |
| `src/persistence/data-preservation.mjs` | persistence | bootstrap-validation | bootstrap-config | `scripts/verify-data-preservation.mjs` | 0 | 1 | M3.03 | — |
| `src/persistence/data-snapshot.mjs` | persistence | bootstrap-validation | bootstrap-config | `scripts/verify-data-preservation.mjs` | 0 | 1 | M3.03 | — |
| `src/persistence/db.mjs` | persistence | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 79 | M3.01 M3.06 M7.03 | — |
| `src/persistence/entities.mjs` | persistence | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 86 | M3.04 M3.05 M7.01 M7.03 M7.04 M7.05 M7.06 M7.07 M8.02 M8.03 M8.04 M8.05 M8.06 M8.07 M8.08 M8.09 | — |
| `src/persistence/index.mjs` | persistence | operator-tool | operator-tooling | `scripts/rollback-model.mjs` | 0 | 1 | M3.01 M3.02 M3.03 M3.04 M3.05 M3.06 M3.07 M3.08 | — |
| `src/persistence/migrator.mjs` | persistence | operator-tool | operator-tooling | `scripts/migrate.mjs` | 0 | 53 | M3.03 | — |
| `src/persistence/repository-memory.mjs` | persistence | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 84 | M2.11 M3.04 | — |
| `src/persistence/repository-postgres.mjs` | persistence | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M2.11 M3.04 M3.06 | — |
| `src/persistence/retention.mjs` | persistence | operator-tool | operator-tooling | `scripts/retention.mjs` | 0 | 3 | M3.08 M7.06 | — |
| `src/persistence/reversibility.mjs` | persistence | bootstrap-validation | bootstrap-config | `scripts/verify-migrations.mjs` | 0 | 1 | M3.03 | — |
| `src/persistence/seed-corpus.mjs` | persistence | bootstrap-validation | bootstrap-config | `scripts/verify-data-preservation.mjs` | 0 | 1 | M3.04 | — |
| `src/persistence/unit-of-work.mjs` | persistence | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M3.06 M7.06 M7.07 M8.05 | — |
| `src/policy/enforcement-point.mjs` | policy | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 81 | M11.04 M4.05 M4.08 M6.01 M8.02 | LIVE-89 |
| `src/policy/engine.mjs` | policy | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 85 | M4.03 M4.04 M4.05 M4.08 | — |
| `src/policy/governance.mjs` | policy | unmounted | unreachable-unclassified | — | 0 | 2 | M11.04 M6.01 M8.02 | — |
| `src/policy/governed.mjs` | policy | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 45 | M4.05 M4.06 | — |
| `src/policy/index.mjs` | policy | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 28 | — | — |
| `src/policy/loader.mjs` | policy | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 95 | M4.02 M4.06 | — |
| `src/policy/model.mts` | policy | unmounted | unreachable-unclassified | — | 0 | 0 | M11.04 M4.01 M4.05 M6.01 M8.02 | — |
| `src/policy/quota.mjs` | policy | production-runtime | production-integration-unproven | `scripts/worker.mjs` | 1 | 10 | M4.07 | — |
| `src/policy/simulator.mjs` | policy | drill-exercise | test-harness-drills | `scripts/policy-simulate.mjs` | 0 | 3 | M4.08 | — |
| `src/policy/versioning.mjs` | policy | unmounted | unreachable-unclassified | — | 0 | 3 | M4.06 | — |
| `src/production/entrypoint.mjs` | production | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 14 | — | LIVE-79 LIVE-81 |
| `src/production/sovereign-console.mjs` | production | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 14 | — | LIVE-79 LIVE-81 |
| `src/readiness/contract.mjs` | readiness | operator-tool | operator-tooling | `scripts/scheduler.mjs` | 0 | 5 | M11.08 | — |
| `src/readiness/deferrals.mjs` | readiness | operator-tool | operator-tooling | `scripts/scheduler.mjs` | 0 | 3 | M11.08 | — |
| `src/readiness/errors.mjs` | readiness | operator-tool | operator-tooling | `scripts/scheduler.mjs` | 0 | 6 | M11.08 | — |
| `src/readiness/evidence.mjs` | readiness | operator-tool | operator-tooling | `scripts/scheduler.mjs` | 0 | 3 | M1.06 M11.04 M11.06 M11.08 M4.03 | — |
| `src/readiness/index.mjs` | readiness | export-barrel | unreachable-unclassified | — | 0 | 0 | M11.08 | — |
| `src/readiness/items.mjs` | readiness | operator-tool | operator-tooling | `scripts/scheduler.mjs` | 0 | 0 | M11.08 | — |
| `src/readiness/judgement.mjs` | readiness | operator-tool | operator-tooling | `scripts/scheduler.mjs` | 0 | 5 | M11.08 | — |
| `src/readiness/render.mjs` | readiness | generator | generator | `scripts/readiness-report.mjs` | 0 | 2 | M11.04 M11.06 M11.08 M11.09 | — |
| `src/recovery/contract.mjs` | recovery | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 3 | M10.08 | — |
| `src/recovery/drill-plan.mjs` | recovery | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 3 | M10.08 | — |
| `src/recovery/errors.mjs` | recovery | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 3 | M10.08 | — |
| `src/recovery/index.mjs` | recovery | drill-exercise | test-harness-drills | `scripts/recovery-drill.mjs` | 0 | 2 | M10.08 | — |
| `src/recovery/integrity.mjs` | recovery | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 3 | M10.08 | — |
| `src/recovery/judgement.mjs` | recovery | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 3 | M10.08 | — |
| `src/recovery/schedule.mjs` | recovery | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 3 | M10.08 M10.09 | — |
| `src/regions/contract.mjs` | regions | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 5 | M10.07 | — |
| `src/regions/errors.mjs` | regions | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 5 | M10.07 | — |
| `src/regions/failover.mjs` | regions | drill-exercise | test-harness-drills | `scripts/recovery-drill.mjs` | 0 | 2 | M10.07 | — |
| `src/regions/health.mjs` | regions | drill-exercise | test-harness-drills | `scripts/chaos-drill.mjs` | 0 | 3 | M10.07 | — |
| `src/regions/impact.mjs` | regions | drill-exercise | test-harness-drills | `scripts/recovery-drill.mjs` | 0 | 2 | M10.07 | — |
| `src/regions/index.mjs` | regions | drill-exercise | test-harness-drills | `scripts/recovery-drill.mjs` | 0 | 2 | M10.07 | — |
| `src/registry/loader.mjs` | registry | unmounted | unreachable-unclassified | — | 0 | 1 | M1.04 M2.01 | — |
| `src/reports/index.mjs` | reports | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M8.09 | — |
| `src/reports/royal-report.mjs` | reports | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M8.05 M8.09 | — |
| `src/root-of-trust/anchor.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | M2.04 M2.06 M2.09 | — |
| `src/root-of-trust/clock.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | M2.09 | — |
| `src/root-of-trust/command-ledger.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | M2.01 M2.05 M2.06 M2.07 | — |
| `src/root-of-trust/commit-barrier.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/fence-sovereign-reaper.mjs` | 19 | 147 | — | — |
| `src/root-of-trust/crown.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | M11.04 M2.01 M2.07 M2.08 M2.09 | — |
| `src/root-of-trust/event-log.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 133 | M2.01 M2.05 | — |
| `src/root-of-trust/fnv-binding.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | — | — |
| `src/root-of-trust/freshness-socket.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/fence-sovereign-reaper.mjs` | 19 | 148 | — | — |
| `src/root-of-trust/halt-switch.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/fence-sovereign-reaper.mjs` | 19 | 136 | M11.04 M2.04 M2.08 | LIVE-68 LIVE-73 |
| `src/root-of-trust/hsm-binding.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | — | — |
| `src/root-of-trust/identity.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/fence-sovereign-reaper.mjs` | 19 | 142 | M11.04 M2.01 M2.03 M2.09 | — |
| `src/root-of-trust/index.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 120 | M2.01 | — |
| `src/root-of-trust/key-provider-local.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 167 | M2.02 M2.03 | — |
| `src/root-of-trust/key-provider-remote.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 167 | M2.02 M2.03 M2.04 | — |
| `src/root-of-trust/key-provider.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 167 | M2.02 M2.03 | — |
| `src/root-of-trust/key-store.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 167 | M2.01 | — |
| `src/root-of-trust/king-key-rotation.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 120 | M2.03 M2.04 M2.09 | — |
| `src/root-of-trust/king-key.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 120 | M2.02 M2.03 M2.04 | — |
| `src/root-of-trust/persistent-log.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 126 | M11.05 M2.05 M2.06 | DRILL-O4/CLOSE-THROW |
| `src/root-of-trust/pkcs11-provider.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 123 | — | ROT-PIN-ENV |
| `src/root-of-trust/policy.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 120 | M2.01 | — |
| `src/root-of-trust/production-boot.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/fence-sovereign-reaper.mjs` | 19 | 207 | — | ROT-PIN-ENV |
| `src/root-of-trust/production-runtime.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | M11.04 | LIVE-32 LIVE-68 |
| `src/root-of-trust/root-intents.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | — | LIVE-41 |
| `src/root-of-trust/royal-authorization.mts` | root-of-trust | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 81 | — | — |
| `src/root-of-trust/royal-command.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/fence-sovereign-reaper.mjs` | 19 | 136 | — | — |
| `src/root-of-trust/sealed-audit.mts` | root-of-trust | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 21 | — | LIVE-30 |
| `src/root-of-trust/state-manifest.mts` | root-of-trust | production-runtime | production-integration-unproven | `scripts/production-entry.mjs` | 1 | 122 | M11.04 | — |
| `src/royal-decision/attestations.mjs` | royal-decision | generator | generator | `scripts/royal-decision-packet.mjs` | 0 | 2 | M11.09 | — |
| `src/royal-decision/contract.mjs` | royal-decision | generator | generator | `scripts/royal-decision-packet.mjs` | 0 | 2 | M11.09 | — |
| `src/royal-decision/errors.mjs` | royal-decision | generator | generator | `scripts/royal-decision-packet.mjs` | 0 | 2 | M11.09 | — |
| `src/royal-decision/index.mjs` | royal-decision | export-barrel | unreachable-unclassified | — | 0 | 0 | M11.09 | — |
| `src/royal-decision/render.mjs` | royal-decision | generator | generator | `scripts/royal-decision-packet.mjs` | 0 | 1 | M11.09 | — |
| `src/scheduling/errors.mjs` | scheduling | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | — | — |
| `src/scheduling/index.mjs` | scheduling | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | — | — |
| `src/scheduling/run-ledger.mjs` | scheduling | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | M3.05 | — |
| `src/scheduling/schedule-policy.mjs` | scheduling | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | — | — |
| `src/scheduling/scheduler.mjs` | scheduling | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 24 | — | — |
| `src/service-levels/budget.mjs` | service-levels | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 27 | M10.02 | — |
| `src/service-levels/index.mjs` | service-levels | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 25 | M10.02 | — |
| `src/service-levels/service-levels.mjs` | service-levels | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 27 | M10.01 M10.02 M10.03 M10.06 M9.05 | — |
| `src/telemetry/index.mjs` | telemetry | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M10.01 | — |
| `src/telemetry/metrics.mjs` | telemetry | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M10.01 | — |
| `src/telemetry/telemetry.mjs` | telemetry | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M10.01 M11.02 M9.02 | — |
| `src/telemetry/tracer.mjs` | telemetry | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 26 | M10.01 M11.02 M9.01 M9.02 | — |
| `src/time/attested-clock.mjs` | time | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 17 | — | — |
| `src/time/errors.mjs` | time | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 17 | — | — |
| `src/time/index.mjs` | time | export-barrel | unreachable-unclassified | — | 0 | 3 | — | — |
| `src/time/policy.mjs` | time | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 17 | — | — |
| `src/time/roughtime.mjs` | time | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 17 | — | — |
| `src/time/transport.mjs` | time | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 17 | — | — |
| `src/time/witness.mjs` | time | operator-tool | operator-tooling | `scripts/time-attest.mjs` | 0 | 3 | — | — |
| `src/transport/index.mjs` | transport | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 5 | — | — |
| `src/transport/problem.mjs` | transport | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 6 | M9.03 | LIVE-90 |
| `src/transport/router.mjs` | transport | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 6 | M9.03 | — |
| `src/transport/server.mjs` | transport | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 5 | M9.03 | LIVE-90 |
| `src/transport/static.mjs` | transport | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 5 | — | — |
| `src/transport/tls.mjs` | transport | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 16 | M9.03 | — |
| `src/transport/wire-headers.mjs` | transport | production-runtime | structural-reachability-only | `scripts/production-entry.mjs` | 0 | 5 | — | — |
