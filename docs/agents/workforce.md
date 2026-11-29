# Jopearl AI specialist workforce

## Execution model

Jopearl AI now exposes 38 specialist profiles (the original 16 delivery/frontend specialists plus 22 domain specialists) alongside six general-purpose agents and the orchestrator. The Python/FastAPI backend exposes authenticated `POST /api/v1/agents/dispatch`; the Cloudflare Worker now exposes compatible authenticated dispatch, JP-Alpha and team-dispatch routes backed by its AES-256-GCM D1 provider-key vault and per-user request limits. Execution records are persisted with the backend database; Worker responses also persist assistant messages and token usage.

These are distinct role prompts, not 38 separately trained foundation models or 38 permanently running processes. The selected profile is routed to the user's configured provider/model engines. Teams and JP-Alpha can coordinate multiple profiles; multi-agent execution remains bounded by provider availability, request limits and configured mode.

## Added domain specialists

| ID | Specialist | Primary remit |
|---|---|---|
| `ai_solutions_architect` | AI Solutions Architect | AI product architecture, model selection, evaluation and governance |
| `ai_engineer` | AI Engineer | Model integration, inference reliability and observability |
| `multi_agent_systems_engineer` | Multi-Agent Systems Engineer | Agent roles, orchestration, bounded concurrency and handoffs |
| `quantitative_developer` | Quantitative Developer | Reproducible quant research and realistic backtesting |
| `trading_systems_engineer` | Trading Systems Engineer | Execution lifecycle, market data, reconciliation and kill switches |
| `financial_risk_specialist` | Financial Risk Specialist | Exposure, liquidity, drawdown and capital-risk analysis |
| `data_scientist` | Data Scientist | Statistical modeling, experimentation and validation |
| `data_engineer` | Data Engineer | Governed ingestion, transformations and data quality |
| `cybersecurity_engineer` | Cybersecurity Engineer | Defensive security, threat modeling and secure design |
| `cloud_platform_engineer` | Cloud Platform Engineer | No-cost hosting, platform operations and cost boundaries |
| `database_engineer` | Database Engineer | Schema, migrations, transactions and data integrity |
| `blockchain_engineer` | Blockchain Engineer | Smart-contract and distributed-ledger risk review |
| `product_strategist` | Product Strategist | User needs, product scope, metrics and roadmap |
| `technology_entrepreneur` | Technology Entrepreneur | Venture validation, unit economics and distribution |
| `business_development_specialist` | Business Development Specialist | Partnerships and evidence-led go-to-market |
| `digital_transformation_consultant` | Digital Transformation Consultant | Workflow modernization and change management |
| `web_application_developer` | Web Application Developer | Accessible, secure and performant web applications |
| `product_ux_designer` | Product and UX Designer | User journeys, mobile ergonomics and accessibility |
| `technical_writer_educator` | Technical Writer and Educator | Documentation, tutorials and learning content |
| `research_scientist` | Research Scientist | Research methods, evidence and reproducibility |
| `computational_optimization_engineer` | Computational Optimization Engineer | Mathematical optimization and algorithmic analysis |
| `enterprise_systems_architect` | Enterprise Systems Architect | Enterprise domains, integrations and governance |

## Mapping the requested role titles

The larger requested title list contains many seniority variants, synonyms and compound titles (for example, Software Engineer, Senior Software Engineer, Principal Software Engineer, and Software Engineer & AI Solutions Architect). These should be represented as searchable role labels mapped to the relevant specialist capability, rather than launching a separate model call and duplicating identical prompts for every title. The new specialists provide the capability foundation; the complete alias/search taxonomy and user-facing team builder are a separate UI/API milestone.

## Safety boundaries

- Trading and quantitative profiles support research, simulation, risk analysis and paper-trading design. They do not authorize live orders.
- Cybersecurity profiles are defensive and do not authorize unauthorized access.
- AI, cloud and platform profiles must respect the strict $0 billing rule.
- Model outputs are untrusted data; validate before execution or consequential action.
- An agent profile is a role prompt, not proof of professional certification or a separately trained model.
