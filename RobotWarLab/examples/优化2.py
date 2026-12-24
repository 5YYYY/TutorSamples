# 优化2：好零件优先收，不够 3 个用 N 补满保出兵节奏
# 核心想法：N 不加属性但能填槽——断产的损失比收 N 更大
def on_cycle(sheet, dataframe, cycle, collect):
    good = dataframe[dataframe["类型"].isin(["A", "L", "S"])]
    for _, row in good.head(3).iterrows():
        collect.append((row["行"], row["列"]))
    normal = dataframe[dataframe["类型"] == "N"]
    for _, row in normal.iterrows():
        if len(collect) >= 3:
            return
        collect.append((row["行"], row["列"]))
