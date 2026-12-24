# 优化3：反序扫描——传送带是会流动的，序号大的格子（第 4/5 行）马上要掉出带外，
# 用 sort_values 把明细表倒过来，先抢救快掉的；好零件不足 3 个用 N 补满，T 绝不碰
# 核心想法：零件被冲走就是白白浪费
def on_cycle(sheet, dataframe, cycle, collect):
    rev = dataframe.sort_values("序号", ascending=False)
    good = rev[rev["类型"].isin(["A", "L", "S"])]
    for _, row in good.iterrows():
        if len(collect) >= 3:
            return
        collect.append((row["行"], row["列"]))
    normal = rev[rev["类型"] == "N"]
    for _, row in normal.iterrows():
        if len(collect) >= 3:
            return
        collect.append((row["行"], row["列"]))
