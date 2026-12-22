# /// script
# requires-python = ">=3.12"
# dependencies = ["lightgbm==4.*", "pandas==2.*", "numpy==2.*", "scikit-learn==1.*"]
# ///
"""표준 도구와의 비교: 조정하지 않은 LightGBM을 scripts/challenger.ts의 once 방식(6개월 창 4개, 창 시작 때 한 번 학습)으로 잰다.
사이트에는 쓰지 않는다. 사용: uv run --no-project scripts/bench-lightgbm.py → data/bench-lightgbm.json"""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
LOT = r"외 ?[0-9]+ ?(?:대|건)|(?:^|[^0-9])(?:[2-9]|[1-9][0-9]+) ?대(?: |/|,|[)]|$)|폐차"  # lib/estimate.ts와 같은 규칙
raw = json.loads((ROOT / "public/data/bids.json").read_text())
f = pd.DataFrame(raw["rows"], columns=raw["cols"])
f = f[(f.special == 0) & f.group.notna() & f.year.notna() & f.km.notna() & ~f.name.str.contains(LOT)].copy()
f["at"] = pd.to_datetime(f.opened)
f["t"] = (f["at"] - pd.Timestamp("2018-01-01")).dt.total_seconds() / 86400 / 365.25
f["age"] = np.maximum(0, 2018 + f.t - f.year.astype(float))
f["lkm"] = np.log(np.maximum(f.km.astype(float), 1000))
f["cc"] = pd.to_numeric(f.cc)
CATS = ["group", "property", "maker", "fuel", "category"]
for c in CATS:
    f[c] = f[c].astype("category")
X = [*CATS, "age", "lkm", "t", "cc"]
end = pd.Timestamp(json.loads((ROOT / "data/metrics.json").read_text())["split"]["testTo"] + " 23:59")

windows, pooled = [], []
for k in (3, 2, 1, 0):
    a, b = end - pd.DateOffset(months=6 * (k + 1)), end - pd.DateOffset(months=6 * k)
    train, test = f[f["at"] < a], f[(f["at"] >= a) & (f["at"] < b)]
    size = train.group.value_counts()
    test = test[test.group.map(size).astype(float).fillna(0) >= 30]  # 지금 모델이 예측하는 계열만
    model = lgb.LGBMRegressor(objective="l1", n_estimators=500, learning_rate=0.04, num_leaves=31, min_child_samples=20,
                              colsample_bytree=0.8, subsample=0.8, subsample_freq=1, random_state=0, verbose=-1, deterministic=True, force_row_wise=True)
    model.fit(train[X], np.log(train.price.astype(float)))
    y = test.price.astype(float)
    ape = (np.exp(model.predict(test[X])) - y).abs() / y
    windows.append({"from": str(a.date()), "n": len(ape), "medianApe": round(float(ape.median()), 3)})
    pooled.append(ape)
ape = pd.concat(pooled)
out = {"testTo": str(end.date()), "inputs": X, "windows": windows, "pooled4": {"n": len(ape), "medianApe": round(float(ape.median()), 3), "within20": round(float((ape <= 0.2).mean()), 3)}}
(ROOT / "data/bench-lightgbm.json").write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n")
print(json.dumps(out, ensure_ascii=False))
