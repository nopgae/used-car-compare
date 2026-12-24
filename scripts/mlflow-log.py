# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["mlflow==3.*"]
# ///
"""scripts/model.ts train이 부른다. stdin으로 받은 {card, model}을 로컬 MLflow(SQLite)에 실행 하나로 남기고 실행 번호를 출력한다.
사용: uv run --no-project scripts/mlflow-log.py <저장 폴더> < {card, model}"""
import json
import os
import sys
from pathlib import Path
from typing import Any

os.environ["MLFLOW_DISABLE_TELEMETRY"] = "true"  # 사용 통계를 밖으로 보내지 않음
os.environ["MLFLOW_DISABLE_AGENT_HINT"] = "1"
os.environ.setdefault("OMP_NUM_THREADS", "3")

import mlflow  # noqa: E402

EXPERIMENT = "낙찰가 모델"


def main(store: Path, payload: dict[str, Any]) -> str:
    card, model = payload["card"], payload["model"]
    store.mkdir(parents=True, exist_ok=True)
    mlflow.set_tracking_uri(f"sqlite:///{store / 'mlflow.db'}")
    if mlflow.get_experiment_by_name(EXPERIMENT) is None:
        mlflow.create_experiment(EXPERIMENT, artifact_location=(store / "artifacts").as_uri())
    mlflow.set_experiment(EXPERIMENT)
    gate = card["gate"]
    with mlflow.start_run(run_name=card["version"]) as run:
        mlflow.log_params({**card["settings"], **{f"data_{k}": v for k, v in card["data"].items()}, "groups": card["groups"],
                           **{f"window{i}_from": w["trainBefore"] for i, w in enumerate(card["windows"], 1)}})
        mlflow.set_tags({"version": card["version"], "code_commit": card["code"]["commit"], "code_dirty": card["code"]["dirty"],
                         "model_sha256": card["modelSha256"], "gate": "첫 버전" if gate is None else "통과" if gate["ok"] else "거절"})
        for i, w in enumerate(card["windows"], 1):  # step = 창 번호(1이 가장 오래된 창)
            mlflow.log_metrics({f"window_{k}": w[k] for k in ("n", "medianApe", "bias", "coverage")}, step=i)
        mlflow.log_metrics({f"pooled_{k}": v for k, v in card["pooled"].items()})
        mlflow.log_dict(card, "card.json")
        mlflow.log_dict(model, "model.json")
        return run.info.run_id


if __name__ == "__main__":
    print(main(Path(sys.argv[1]), json.load(sys.stdin)))
