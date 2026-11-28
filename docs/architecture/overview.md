# Jopearl AI architecture

Android client → authenticated API → context and memory retrieval → chief orchestrator → model routing and/or specialist agents → approved tools → response synthesis and verification → persistence and audit → client.

## Principles
- Provider-independent model gateway; provider SDKs do not leak into application contracts.
- Simple requests use the smallest suitable workflow.
- Every tool has declared capabilities, scoped permissions, timeouts and audit records.
- User data is isolated by authenticated identity and ownership checks.
- Retrieved documents, web pages, tool output and model output are untrusted until validated.
- Durable workflows are idempotent and recoverable.

Integrate hosted and open-weight models first. Build proprietary orchestration, evaluation, memory and agent systems. Fine-tuning and foundation-model training are later, separately evaluated research programmes.
