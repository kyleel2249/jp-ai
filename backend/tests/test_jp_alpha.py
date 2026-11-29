from app.api.jp_alpha import WORKFORCE, select_workforce


def test_jp_alpha_deep_mode_integrates_all_sixteen_specialists():
    assert select_workforce("Build a secure mobile app", "deep") == WORKFORCE
    assert len(WORKFORCE) == 16
    assert len(set(WORKFORCE)) == 16


def test_jp_alpha_auto_mode_routes_to_relevant_specialists_and_reviewers():
    selected = select_workforce("Debug a secure Android API and add automated tests", "auto")
    assert "android_capacitor_engineer" in selected
    assert "cybersecurity_specialist" in selected
    assert "qa_automation_engineer" in selected or "automated_testing_expert" in selected
    assert "principal_software_architect" in selected
    assert len(selected) <= 12


def test_jp_alpha_fast_and_consensus_modes_are_distinct():
    assert select_workforce("Anything", "fast") == ["general", "analysis"]
    assert select_workforce("Anything", "consensus") == [
        "research", "analysis", "cybersecurity_specialist", "automated_testing_expert"
    ]


def test_jp_alpha_frontend_task_uses_frontend_workforce():
    selected = select_workforce("Build a responsive HTML JavaScript interface with accessibility", "auto")
    assert "principal_frontend_architect" in selected
    assert "html5_specialist" in selected
    assert "javascript_runtime_engineer" in selected
    assert "accessibility_specialist" in selected



def test_jp_alpha_registry_contains_all_requested_specialist_agents():
    from app.api.agents import AGENTS

    assert set(WORKFORCE).issubset(AGENTS)



def test_jp_alpha_consensus_expands_to_cover_each_configured_engine():
    selected = select_workforce("Anything", "consensus", engine_count=8)
    assert len(selected) == 8
    assert len(set(selected)) == 8
    assert set({"research", "analysis", "cybersecurity_specialist", "automated_testing_expert"}).issubset(selected)
