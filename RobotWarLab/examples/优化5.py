# 优化5：综合评分——类型基础分（A10 > S5 > L4 > N1，T 直接 -100 硬排除）
#   + 品质分 + 深行抢救分（第 4/5 行快掉出传送带，+2 分优先救）
# 装配台跨 cycle 记账：本轮带太差时只收 1~2 个好零件留空槽下轮接着凑，
#   只差 1 个装满才用 N 补齐，差 2 个以上宁可等——保证每个兵都是好零件，宁慢勿滥
memo = {"saved": 0}  # 全局变量：记账装配台上已有几个零件

def on_cycle(sheet, dataframe, cycle, collect):
    saved = memo["saved"]
    need = 3 - saved  # 装配台还差几个才满槽
    df = dataframe.assign(
        分=dataframe["类型"].map({"A": 10, "S": 5, "L": 4, "N": 1, "T": -100, "": -100})
        + dataframe["品质"] * 0.3
        + (dataframe["行"] >= 4) * 2
    )
    good = df[df["分"] > 0].sort_values("分", ascending=False)
    als = good[good["类型"].isin(["A", "L", "S"])]
    normal = good[good["类型"] == "N"]
    # 只收好零件，数量按装配台缺口控制
    for _, row in als.iterrows():
        if len(collect) >= need:
            break
        collect.append((row["行"], row["列"]))
    # 只差 1 个才用 N 补齐，差得多就等下一轮
    if len(collect) == need - 1:
        for _, row in normal.sort_values("分", ascending=False).iterrows():
            if len(collect) >= need:
                break
            collect.append((row["行"], row["列"]))
    # 记账：装满 3 个立即出兵、清空装配台
    saved = (saved + len(collect)) % 3
    memo["saved"] = saved
