from app.api.agents import _select_specialists


def test_orchestrator_selects_relevant_specialist_and_analysis():
    assert _select_specialists("Debug this Python API bug") == ["coding", "analysis"]
    assert _select_specialists("Research the evidence and compare options") == ["research", "analysis"]
    assert _select_specialists("Write an email proposal") == ["writing", "analysis"]
    assert _select_specialists("Create a roadmap and milestones") == ["planning", "analysis"]


def test_orchestrator_uses_research_and_analysis_for_general_tasks():
    assert _select_specialists("Explain how photosynthesis works") == ["research", "analysis"]
