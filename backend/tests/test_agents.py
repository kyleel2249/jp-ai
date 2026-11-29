from app.api.agents import _select_specialists


def test_orchestrator_selects_relevant_specialist_and_analysis():
    assert _select_specialists("Debug this Python API bug") == ["coding", "analysis"]
    assert _select_specialists("Research the evidence and compare options") == ["research", "analysis"]
    assert _select_specialists("Write an email proposal") == ["writing", "analysis"]
    assert _select_specialists("Create a roadmap and milestones") == ["planning", "analysis"]


def test_orchestrator_uses_research_and_analysis_for_general_tasks():
    assert _select_specialists("Explain how photosynthesis works") == ["research", "analysis"]


def test_specialist_registry_contains_requested_delivery_and_frontend_roles():
    from app.api.agents import AGENTS, TEAMS

    expected = {
        "principal_software_architect", "senior_full_stack_engineer",
        "android_capacitor_engineer", "backend_infrastructure_engineer",
        "cybersecurity_specialist", "devops_engineer", "qa_automation_engineer",
        "principal_frontend_architect", "senior_software_engineer", "html5_specialist",
        "javascript_runtime_engineer", "ui_ux_engineer", "accessibility_specialist",
        "application_security_engineer", "performance_engineer", "automated_testing_expert",
    }
    assert expected.issubset(AGENTS)
    assert set(TEAMS["software_delivery"]["agents"]) == {
        "principal_software_architect", "senior_full_stack_engineer",
        "android_capacitor_engineer", "backend_infrastructure_engineer",
        "cybersecurity_specialist", "devops_engineer", "qa_automation_engineer",
    }
    assert set(TEAMS["frontend_experience"]["agents"]) == {
        "principal_frontend_architect", "senior_software_engineer", "html5_specialist",
        "javascript_runtime_engineer", "ui_ux_engineer", "accessibility_specialist",
        "application_security_engineer", "performance_engineer", "automated_testing_expert",
    }


def test_domain_workforce_profiles_are_dispatchable():
    from app.api.agents import AGENTS

    expected = {
        "ai_solutions_architect", "ai_engineer", "multi_agent_systems_engineer",
        "quantitative_developer", "trading_systems_engineer", "financial_risk_specialist",
        "data_scientist", "data_engineer", "cybersecurity_engineer",
        "cloud_platform_engineer", "database_engineer", "blockchain_engineer",
        "product_strategist", "technology_entrepreneur",
        "business_development_specialist", "digital_transformation_consultant",
        "web_application_developer", "product_ux_designer",
        "technical_writer_educator", "research_scientist",
        "computational_optimization_engineer", "enterprise_systems_architect",
    }
    assert expected.issubset(AGENTS)
    assert all(AGENTS[agent]["instruction"] for agent in expected)
    assert len(AGENTS) == 40
