from app.retrieval.recommend import RecommendationFilter


def test_recommendation_filter_requires_every_field() -> None:
    # OpenAI's strict mode accepts no defaults other than null, so none are set.
    assert all(field.is_required() for field in RecommendationFilter.model_fields.values())
