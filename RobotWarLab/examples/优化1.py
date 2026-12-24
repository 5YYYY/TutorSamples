# 优化1：用布尔筛选只挑 A/L/S，凑不齐 3 个就少收，宁缺毋滥等下一轮
def on_cycle(sheet, dataframe, cycle, collect):
    good = dataframe[dataframe["类型"].isin(["A", "L", "S"])]
    for _, row in good.iterrows():
        if len(collect) >= 3:
            return
        collect.append((row["行"], row["列"]))
