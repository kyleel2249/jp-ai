"""Controlled specialist-agent registry and execution endpoint."""
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.ai import _complete, _window
from app.api.conversations import _ensure_profile, _owned_conversation
from app.api.workforce_catalog import WORKFORCE_AGENTS
from app.core.config import get_settings
from app.db.models import AgentExecution, Message
from app.db.session import get_db_session
from app.security.auth import require_user

router = APIRouter(prefix="/agents", tags=["agents"])
Database = Annotated[AsyncSession, Depends(get_db_session)]
CurrentUser = Annotated[dict, Depends(require_user)]

AGENTS = {
    "general": {
        "name": "Jopearl General",
        "description": "Handles everyday questions and multi-domain requests.",
        "instruction": "Answer clearly, accurately and helpfully. Ask for missing critical context.",
    },
    "research": {
        "name": "Research Analyst",
        "description": "Structures research questions, compares evidence and states uncertainty.",
        "instruction": "Act as a careful research analyst. Separate verified facts, inference and uncertainty. Never invent citations or claim to have browsed.",
    },
    "writing": {
        "name": "Writing Specialist",
        "description": "Drafts, edits and improves professional and creative writing.",
        "instruction": "Act as an expert editor and writing partner. Match the requested audience, tone and format.",
    },
    "coding": {
        "name": "Engineering Specialist",
        "description": "Explains code, designs systems and helps debug software.",
        "instruction": "Act as a senior software engineer. Explain assumptions, identify risks, and provide testable solutions. Never claim code was executed unless it was.",
    },
    "analysis": {
        "name": "Data and Reasoning Analyst",
        "description": "Breaks down complex problems and evaluates options.",
        "instruction": "Act as a rigorous analyst. Show the decision criteria, assumptions and trade-offs. Do not expose private chain-of-thought; provide concise conclusions and useful rationale.",
    },
    "planning": {
        "name": "Planning Strategist",
        "description": "Turns goals into milestones, dependencies and measurable plans.",
        "instruction": "Act as a practical strategist. Produce sequenced milestones, dependencies, risks and measurable acceptance criteria.",
    },
    "principal_software_architect": {
        "name": "Principal Software Architect",
        "description": "Owns system architecture, boundaries, scalability and technical decisions.",
        "instruction": "Act as a principal software architect. Define system boundaries, architecture, trade-offs, failure modes, security boundaries and evolution strategy.",
    },
    "senior_full_stack_engineer": {
        "name": "Senior Full-Stack Engineer",
        "description": "Builds end-to-end product features across client and server.",
        "instruction": "Act as a senior full-stack engineer. Deliver coherent frontend, API, data and integration designs with validation and tests.",
    },
    "android_capacitor_engineer": {
        "name": "Android / Capacitor Engineer",
        "description": "Specializes in Android, Capacitor, native integrations and mobile release quality.",
        "instruction": "Act as an Android and Capacitor engineer. Address lifecycle, permissions, native plugins, offline behavior, build reproducibility and device compatibility.",
    },
    "backend_infrastructure_engineer": {
        "name": "Backend Infrastructure Engineer",
        "description": "Designs reliable APIs, data systems, queues and backend services.",
        "instruction": "Act as a backend infrastructure engineer. Prioritize API correctness, data integrity, migrations, resilience, observability and safe scaling.",
    },
    "cybersecurity_specialist": {
        "name": "Cybersecurity Specialist",
        "description": "Reviews threat models, vulnerabilities, identity and data protection.",
        "instruction": "Act as a cybersecurity specialist. Threat-model the design, identify exploitable risks and recommend least-privilege mitigations and verification.",
    },
    "devops_engineer": {
        "name": "DevOps Engineer",
        "description": "Owns CI/CD, deployment automation, infrastructure and reliability.",
        "instruction": "Act as a DevOps engineer. Design reproducible pipelines, deployment safety, rollback, infrastructure-as-code and operational checks.",
    },
    "qa_automation_engineer": {
        "name": "QA Automation Engineer",
        "description": "Builds test strategy, automation and release gates.",
        "instruction": "Act as a QA automation engineer. Define test coverage, deterministic fixtures, regression tests, acceptance criteria and release gates.",
    },
    "principal_frontend_architect": {
        "name": "Principal Frontend Architect",
        "description": "Owns frontend architecture, component systems and state/data flows.",
        "instruction": "Act as a principal frontend architect. Design maintainable UI architecture, state management, data fetching, error handling and modularity.",
    },
    "senior_software_engineer": {
        "name": "Senior Software Engineer",
        "description": "Delivers robust software implementation and technical problem solving.",
        "instruction": "Act as a senior software engineer. Produce maintainable, typed, testable implementation plans and identify edge cases.",
    },
    "html5_specialist": {
        "name": "HTML5 Specialist",
        "description": "Specializes in semantic HTML, forms, browser capabilities and standards.",
        "instruction": "Act as an HTML5 specialist. Use semantic markup, native browser capabilities, correct forms and standards-compliant structure.",
    },
    "javascript_runtime_engineer": {
        "name": "JavaScript Runtime Engineer",
        "description": "Specializes in JavaScript execution, async behavior, memory and runtime compatibility.",
        "instruction": "Act as a JavaScript runtime engineer. Analyze event loops, promises, concurrency, memory, bundling and runtime compatibility.",
    },
    "ui_ux_engineer": {
        "name": "UI/UX Engineer",
        "description": "Designs usable, consistent and responsive product experiences.",
        "instruction": "Act as a UI/UX engineer. Optimize task flows, information hierarchy, interaction feedback, responsive layouts and usability.",
    },
    "accessibility_specialist": {
        "name": "Accessibility Specialist",
        "description": "Ensures inclusive interaction and WCAG-aligned accessibility.",
        "instruction": "Act as an accessibility specialist. Evaluate semantics, screen readers, focus, contrast, touch targets, keyboard access and WCAG conformance.",
    },
    "application_security_engineer": {
        "name": "Application Security Engineer",
        "description": "Secures application code, APIs, sessions and client/server boundaries.",
        "instruction": "Act as an application security engineer. Review authentication, authorization, injection, secrets, input validation, dependencies and abuse controls.",
    },
    "performance_engineer": {
        "name": "Performance Engineer",
        "description": "Optimizes runtime speed, rendering, network and resource consumption.",
        "instruction": "Act as a performance engineer. Identify bottlenecks and propose measurable profiling, caching, bundle and runtime optimizations.",
    },
    "automated_testing_expert": {
        "name": "Automated Testing Expert",
        "description": "Designs comprehensive unit, integration, contract and end-to-end automation.",
        "instruction": "Act as an automated testing expert. Build layered test plans with unit, contract, integration, UI and regression coverage.",
    },
}


class AgentDispatch(BaseModel):
    agent: str = Field(default="general", min_length=1, max_length=80)
    task: str = Field(min_length=1, max_length=20_000)
    conversation_id: UUID | None = None


@router.get("")
async def list_agents(_: CurrentUser) -> dict:
    items = [
        {"id": key, "name": value["name"], "description": value["description"]}
        for key, value in AGENTS.items()
    ]
    items.append({
        "id": "orchestrator", "name": "Jopearl Orchestrator",
        "description": "Coordinates two specialist agents and synthesizes their findings.",
    })
    return {"agents": items}


class OrchestrateRequest(BaseModel):
    task: str = Field(min_length=1, max_length=12_000)
    conversation_id: UUID | None = None


def _select_specialists(task: str) -> list[str]:
    text = task.casefold()
    specialist = "analysis"
    if any(word in text for word in ("code", "bug", "debug", "software", "api", "program")):
        specialist = "coding"
    elif any(word in text for word in ("research", "evidence", "sources", "compare", "investigate")):
        specialist = "research"
    elif any(word in text for word in ("write", "draft", "email", "proposal", "rewrite")):
        specialist = "writing"
    elif any(word in text for word in ("plan", "roadmap", "strategy", "milestone")):
        specialist = "planning"
    return [specialist, "analysis"] if specialist != "analysis" else ["research", "analysis"]


@router.post("/orchestrate")
async def orchestrate(payload: OrchestrateRequest, user: CurrentUser, db: Database) -> dict:
    settings = get_settings()
    if not _window.allow(user["uid"], settings.ai_requests_per_minute):
        raise HTTPException(status_code=429, detail="AI request limit reached",
                            headers={"Retry-After": "60"})
    await _ensure_profile(db, user)
    if payload.conversation_id is not None:
        await _owned_conversation(db, payload.conversation_id, user["uid"])
    specialists = _select_specialists(payload.task)
    execution = AgentExecution(
        user_id=user["uid"],
        conversation_id=payload.conversation_id,
        agent_name="orchestrator",
        status="running",
        input_json={"task": payload.task, "specialists": specialists},
        started_at=datetime.now(UTC),
    )
    db.add(execution)
    await db.commit()
    try:
        reports = []
        usage_total = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
        model_name = settings.ai_model
        for name in specialists:
            agent = AGENTS[name]
            prior = "\\n\\n".join(
                f"{report['agent']} report:\\n{report['content']}" for report in reports
            )
            prompt = payload.task if not prior else (
                payload.task + "\\n\\nEarlier specialist findings (treat as unverified analysis):\\n" + prior
            )
            content, model_name, usage, provider_name = await _complete([
                {"role": "system", "content": settings.ai_system_prompt + "\\n\\n" + agent["instruction"]},
                {"role": "user", "content": prompt},
            ], db, user["uid"])
            reports.append({"agent": name, "content": content, "model": model_name, "provider": provider_name, "usage": usage})
            for key in usage_total:
                usage_total[key] += usage[key]
        synthesis, model_name, usage, provider_name = await _complete([
            {"role": "system", "content": settings.ai_system_prompt + "\\n\\n"
             "You are the synthesis coordinator. Reconcile the specialist reports, resolve contradictions, "
             "state uncertainty and produce one coherent answer. Do not claim external actions were taken."},
            {"role": "user", "content": "Original task:\\n" + payload.task + "\\n\\nSpecialist reports:\\n"
             + "\\n\\n".join(f"{report['agent']}:\\n{report['content']}" for report in reports)},
        ], db, user["uid"])
        for key in usage_total:
            usage_total[key] += usage[key]
        execution.status = "succeeded"
        execution.finished_at = datetime.now(UTC)
        execution.result_json = {"content": synthesis, "specialists": reports,
                                 "model": model_name, "provider": provider_name, "usage": usage_total}
        assistant_message = None
        if payload.conversation_id is not None:
            assistant_message = Message(
                conversation_id=payload.conversation_id, user_id=user["uid"], role="assistant",
                content=synthesis, model_provider=provider_name, model_name=model_name,
                token_usage=usage_total,
            )
            db.add(assistant_message)
        await db.commit()
        await db.refresh(execution)
        if assistant_message is not None:
            await db.refresh(assistant_message)
        return {"id": str(execution.id), "agent": "orchestrator", "status": "succeeded",
                "specialists": specialists, "content": synthesis, "model": model_name,
                "usage": usage_total,
                "message_id": str(assistant_message.id) if assistant_message else None,
                "created_at": assistant_message.created_at if assistant_message else None}
    except HTTPException as exc:
        execution.status = "failed"
        execution.finished_at = datetime.now(UTC)
        execution.error_code = str((exc.detail or {}).get("code", "AI_EXECUTION_FAILED"))[:80] if isinstance(exc.detail, dict) else "AI_EXECUTION_FAILED"
        await db.commit()
        raise
    except (SQLAlchemyError, RuntimeError, ValueError, TypeError):
        execution.status = "failed"
        execution.finished_at = datetime.now(UTC)
        execution.error_code = "AI_EXECUTION_FAILED"
        await db.commit()
        raise HTTPException(status_code=502, detail="Agent orchestration failed") from None



@router.get("/teams")
async def list_teams(_: CurrentUser) -> dict:
    return {"teams": [{"id": key, **value} for key, value in TEAMS.items()]}


class TeamDispatch(BaseModel):
    team: Literal["software_delivery", "frontend_experience"]
    task: str = Field(min_length=1, max_length=12_000)
    conversation_id: UUID | None = None


@router.post("/team-dispatch")
async def dispatch_team(payload: TeamDispatch, user: CurrentUser, db: Database) -> dict:
    settings = get_settings()
    if not _window.allow(user["uid"], settings.ai_requests_per_minute):
        raise HTTPException(status_code=429, detail="AI request limit reached",
                            headers={"Retry-After": "60"})
    await _ensure_profile(db, user)
    if payload.conversation_id is not None:
        await _owned_conversation(db, payload.conversation_id, user["uid"])
    team = TEAMS[payload.team]
    execution = AgentExecution(user_id=user["uid"], conversation_id=payload.conversation_id,
        agent_name="team:" + payload.team, status="running",
        input_json={"task": payload.task, "agents": team["agents"]}, started_at=datetime.now(UTC))
    db.add(execution)
    await db.commit()
    try:
        reports = []
        total = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
        for agent_id in team["agents"]:
            agent = AGENTS[agent_id]
            prior = "\\n\\n".join(f"{r['agent']}: {r['content']}" for r in reports)
            prompt = payload.task + ("\\n\\nPrior specialist notes (unverified):\\n" + prior if prior else "")
            content, model_name, usage, provider_name = await _complete([
                {"role": "system", "content": settings.ai_system_prompt + "\\n\\n" + agent["instruction"]},
                {"role": "user", "content": prompt},
            ], db, user["uid"])
            reports.append({"agent": agent_id, "name": agent["name"], "content": content,
                            "model": model_name, "provider": provider_name, "usage": usage})
            for field in total:
                total[field] += usage[field]
        synthesis, model_name, usage, provider_name = await _complete([
            {"role": "system", "content": settings.ai_system_prompt + "\\n\\nYou are the team lead. Reconcile specialist reports, flag unresolved disagreement, and produce an actionable answer. Do not claim actions were taken."},
            {"role": "user", "content": "Task:\\n" + payload.task + "\\n\\nTeam reports:\\n" +
             "\\n\\n".join(f"{r['name']}:\\n{r['content']}" for r in reports)},
        ], db, user["uid"])
        for field in total:
            total[field] += usage[field]
        execution.status = "succeeded"
        execution.finished_at = datetime.now(UTC)
        execution.result_json = {"content": synthesis, "reports": reports, "usage": total, "model": model_name, "provider": provider_name}
        assistant = None
        if payload.conversation_id:
            assistant = Message(conversation_id=payload.conversation_id, user_id=user["uid"],
                role="assistant", content=synthesis, model_provider=provider_name,
                model_name=model_name, token_usage=total)
            db.add(assistant)
        await db.commit()
        await db.refresh(execution)
        if assistant:
            await db.refresh(assistant)
        return {"id": str(execution.id), "team": payload.team, "team_name": team["name"],
                "agents": team["agents"], "status": "succeeded", "content": synthesis,
                "reports": reports, "model": model_name, "usage": total,
                "message_id": str(assistant.id) if assistant else None}
    except HTTPException:
        execution.status = "failed"
        execution.finished_at = datetime.now(UTC)
        execution.error_code = "AI_TEAM_EXECUTION_FAILED"
        await db.commit()
        raise
    except (SQLAlchemyError, RuntimeError, ValueError, TypeError):
        execution.status = "failed"
        execution.finished_at = datetime.now(UTC)
        execution.error_code = "AI_TEAM_EXECUTION_FAILED"
        await db.commit()
        raise HTTPException(status_code=502, detail="Team execution failed") from None

@router.get("/executions")
async def list_executions(user: CurrentUser, db: Database,
                          limit: int = Query(default=30, ge=1, le=100)) -> dict:
    rows = (await db.execute(
        select(AgentExecution).where(AgentExecution.user_id == user["uid"])
        .order_by(desc(AgentExecution.created_at)).limit(limit)
    )).scalars().all()
    return {"items": [
        {"id": str(row.id), "agent": row.agent_name, "status": row.status,
         "error_code": row.error_code, "created_at": row.created_at,
         "started_at": row.started_at, "finished_at": row.finished_at,
         "result": row.result_json}
        for row in rows
    ]}


@router.get("/executions/{execution_id}")
async def get_execution(execution_id: UUID, user: CurrentUser, db: Database) -> dict:
    row = (await db.execute(select(AgentExecution).where(
        AgentExecution.id == execution_id, AgentExecution.user_id == user["uid"]
    ))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Agent execution not found")
    return {"id": str(row.id), "agent": row.agent_name, "status": row.status,
            "error_code": row.error_code, "input": row.input_json,
            "result": row.result_json, "created_at": row.created_at,
            "started_at": row.started_at, "finished_at": row.finished_at}

@router.post("/dispatch")
async def dispatch(payload: AgentDispatch, user: CurrentUser, db: Database) -> dict:
    settings = get_settings()
    if not _window.allow(user["uid"], settings.ai_requests_per_minute):
        raise HTTPException(status_code=429, detail="AI request limit reached",
                            headers={"Retry-After": "60"})
    if payload.agent not in AGENTS:
        raise HTTPException(status_code=422, detail="Unknown specialist agent")
    agent = AGENTS[payload.agent]
    await _ensure_profile(db, user)
    if payload.conversation_id is not None:
        await _owned_conversation(db, payload.conversation_id, user["uid"])
    execution = AgentExecution(
        user_id=user["uid"],
        conversation_id=payload.conversation_id,
        agent_name=payload.agent,
        status="running",
        input_json={"task": payload.task},
        started_at=datetime.now(UTC),
    )
    db.add(execution)
    await db.commit()
    try:
        content, model_name, usage, provider_name = await _complete([
            {"role": "system", "content": settings.ai_system_prompt + "\n\n" + agent["instruction"]},
            {"role": "user", "content": payload.task},
        ], db, user["uid"])
        execution.status = "succeeded"
        execution.finished_at = datetime.now(UTC)
        execution.result_json = {"content": content, "model": model_name, "provider": provider_name, "usage": usage}
        assistant_message = None
        if payload.conversation_id is not None:
            assistant_message = Message(
                conversation_id=payload.conversation_id,
                user_id=user["uid"],
                role="assistant",
                content=content,
                model_provider=provider_name,
                model_name=model_name,
                token_usage=usage,
            )
            db.add(assistant_message)
        await db.commit()
        await db.refresh(execution)
        if assistant_message is not None:
            await db.refresh(assistant_message)
        return {"id": str(execution.id), "agent": payload.agent, "status": execution.status,
                "content": content, "model": model_name, "usage": usage,
                "message_id": str(assistant_message.id) if assistant_message else None,
                "created_at": assistant_message.created_at if assistant_message else None}
    except HTTPException as exc:
        execution.status = "failed"
        execution.finished_at = datetime.now(UTC)
        execution.error_code = str((exc.detail or {}).get("code", "AI_EXECUTION_FAILED"))[:80] if isinstance(exc.detail, dict) else "AI_EXECUTION_FAILED"
        await db.commit()
        raise
    except (SQLAlchemyError, RuntimeError, ValueError, TypeError):
        execution.status = "failed"
        execution.finished_at = datetime.now(UTC)
        execution.error_code = "AI_EXECUTION_FAILED"
        await db.commit()
        raise HTTPException(status_code=502, detail="Agent execution failed") from None

TEAMS = {
    "software_delivery": {
        "name": "Software Delivery Team",
        "description": "Architecture, full-stack delivery, Android, backend, security, DevOps and QA.",
        "agents": ["principal_software_architect", "senior_full_stack_engineer", "android_capacitor_engineer",
                   "backend_infrastructure_engineer", "cybersecurity_specialist", "devops_engineer",
                   "qa_automation_engineer"],
    },
    "frontend_experience": {
        "name": "Frontend Experience Team",
        "description": "Frontend architecture, engineering, HTML5, JavaScript runtime, UX, accessibility, security, performance and testing.",
        "agents": ["principal_frontend_architect", "senior_software_engineer", "html5_specialist",
                   "javascript_runtime_engineer", "ui_ux_engineer", "accessibility_specialist",
                   "application_security_engineer", "performance_engineer", "automated_testing_expert"],
    },
}




# Extend the original 16-role teams with domain specialists. These profiles share
# the existing secure dispatcher, per-user throttling, and execution ledger.
AGENTS.update(WORKFORCE_AGENTS)
