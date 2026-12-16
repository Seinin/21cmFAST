> 本册合并自 `ACG_MCG_manual.md`（概念编）与 `ACG_MCG_dataflow.md`（调用编），正文原样保留，只加编次与简介。
> 合并日期：2026-10-31。
>
> 两编的分工：**第一编讲每个量/函数是什么、公式长什么样**；**第二编讲一次红移步里谁调用谁、数据往哪流**。
> 先读第一编立概念，再读第二编看调用链；只想查"某个数怎么算"的，直接跳第一编对应小节。

# 第一编 · 概念：ACG/MCG 模型

> 原文件：`ACG_MCG_manual.md` · 《21cmFAST ACG/MCG》

---

## 1. 概览

21cmFAST 的核心任务是：给定密度场，计算每个位置的 **电离光子产率**。

暗物质晕按气体冷却能力分两类：

- **ACG（Atomic Cooling Galaxies）**：$M > M_{\rm acg}$，Lyα 原子冷却打开，形成 Pop II 恒星
- **MCG（Molecular Cooling Galaxies）**：$M < M_{\rm acg}$，仅靠微量 $\rm H_2$ 分子冷却，形成 Pop III 恒星

二者有独立的 $f_\star, f_{\rm esc}, N_\gamma/M_\star$，但共用同一套积分/采样框架。

---

## 2. 核心公式

整个体系围绕下面公式展开。电离光子总产率 = 将所有质量区间内晕的贡献积起来：

$$
\boxed{N_{\rm ion} = \int_{\ln M_{\rm min}}^{\ln M_{\rm max}} \underbrace{\frac{dn}{d\ln M}}_{\rm HMF} \;\cdot\; \underbrace{M \cdot f_\star(M) \cdot f_{\rm esc}(M) \cdot N_{\gamma/\rm baryon} \cdot \frac{\Omega_b}{\Omega_m}}_{\text{单晕产额}} \; d\ln M}
$$

被积函数的形状由幂律 $\times$ 指数截断控制：

$$
\frac{dN_{\rm ion}}{d\ln M} \;\propto\; f_\star(M) \cdot f_{\rm esc}(M) \cdot M \cdot e^{-M_{\rm turn}/M}
$$

其中：

- **$dn/d\ln M$**（质量函数）— 宇宙学决定每个质量区间有多少晕，§3 给出两种计算方式
- **$f_\star(M), f_{\rm esc}(M)$**（标度关系）— 天体物理决定每个晕产出多少光子，§5 给出具体形式
- **$e^{-M_{\rm turn}/M}$**（低质量指数截断）— 反馈物理决定小晕被抑制多少，$M_{\rm turn}$ 的取值见 §4
- MCG 多一个 $e^{-M/M_{\rm acg}}$ 高质量端截断，以及 LW 反馈对 $M_{\rm turn}$ 的修正（§4.3）

**结构**：§3 解决"用积分还是用抽样来算"；§4 确定积分边界 $[M_{\rm min}, M_{\rm max}]$；§5 确定 $f_\star(M), f_{\rm esc}(M)$ 的函数形状；§6 把前面各部件组装成可调用的被积函数，送入 GSL 引擎；§7 解释参数如何从 Python 传入 C 结构体；§8 讲离散抽样这条路径；§9 给出一个时步的完整调用链。

### 2.1 ζ 的三种处理方式

把上式"单晕产额"中除 HMF 外的天体物理因子合并为单个电离效率：

$$
\zeta(M) \;\equiv\; \frac{\Omega_b}{\Omega_m} \cdot f_\star(M) \cdot f_{\rm esc}(M) \cdot N_{\gamma/\rm baryon}
$$

$\zeta$ 的物理含义是"每单位重子物质最终贡献出多少可逃逸的电离光子"。代码中用 `SOURCE_MODEL` 在三种处理方式间切换：

| `SOURCE_MODEL`                                              | 名称                  | ζ 的形态                                                                                                                                                                                                                                                              | 核心逻辑                                                        |
| ------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `"CONST-ION-EFF"`（0）                                      | 常量电离效率          | $\zeta = {\rm HII\_EFF\_FACTOR}$（常数，默认 30）                                                                                                                                                                                                                    | 单参数吸收模型：无质量依赖、无 mini-halos                       |
| `"E-INTEGRAL"`（1）                                         | Eulerian 全局均值归一 | $\zeta(M) = \zeta_{10} \cdot \tilde{f}_\star(M)\, \tilde{f}_{\rm esc}(M)$，其中 $\zeta_{10} = 10^{F\_STAR10} \cdot 10^{F\_ESC10} \cdot {\rm POP2\_ION} \cdot \frac{\Omega_b}{\Omega_m}$ | 形状随$M$ 变化；整体归一固定为 $10^{10}\,M_\odot$ 基准晕的全局平均值 |                                                                 |
| `"L-INTEGRAL"` / `"DEXM-ESF"` / `"CHMF-SAMPLER"`（≥2） | Lagrangian 逐晕       | 每个晕单独：$M \cdot f_\star(M) \cdot f_{\rm esc}(M) \cdot N_{\gamma/\rm baryon} \cdot \frac{\Omega_b}{\Omega_m}$                                                                                                                                                    | 源网格离散化为晕样本，逐晕计算，保留 Poisson 散粒噪声（见 §8） |

**方式 1（常量，`SOURCE_MODEL=0`）的逻辑**：Mesinger+2011 的原始单参数模型。$f_\star$、$f_{\rm esc}$、$N_{\gamma/\rm baryon}$ 的全部信息被吸收进一个常数 $\zeta = {\rm HII\_EFF\_FACTOR}$，与晕质量、红移均无关。于是 $\zeta$ 可以提出积分号，电离判据退化为 $N_{\rm ion} = \zeta \cdot f_{\rm coll}$（条件版为 $\zeta \cdot f_{\rm coll}(\delta, R)$）。代码中：`IonisationBox.c` 置 `ion_eff_factor_gl = HII_EFF_FACTOR`、`ion_eff_factor_mini_gl = 0`；`SpinTemperatureBox.c` 计算全局 $Q_{\rm HI}$ 初值时置 `ION_EFF_FACTOR = HII_EFF_FACTOR`，并注释 *"no mini-halos when SOURCE_MODEL=0"*。即方式 1 下 mini-halos 一律关闭，`mass_dep_zeta = (SOURCE_MODEL > 0)` 为假，$f_\star(M)$ 不随质量变化。

**方式 2（全局均值归一，`SOURCE_MODEL=1`）的逻辑**：Park+2019 的质量依赖参数化。三个自由参数取 $10^{10}\,M_\odot$ 晕处的基准值：$f_{\star,10}=10^{F\_STAR10}$（`F_STAR10` 默认 $-1.3$，log10 单位）、$f_{{\rm esc},10}=10^{F\_ESC10}$（默认 $-1.0$）、$N_{\gamma/\rm baryon}={\rm POP2\_ION}$。"全局均值归一"体现在两步：

1. **形状部分**：`scaling_relations.c` 输出相对标度 $f_{\rm rel}(M)$——幂律/双幂律形状，在基准质量 $M_{\rm piv}=10^{10}\,M_\odot$ 处归一为 1（§5）。Path A 的 GSL 积分对 $f_{\rm rel}(M)$ 逐质量积分（§6.1）；
2. **整体归一部分**：积分结果再乘全局均值因子 ${\rm ION\_EFF\_FACTOR} = F\_STAR10_{\rm lin}\cdot F\_ESC10_{\rm lin}\cdot {\rm POP2\_ION}$。C 端直接相乘（`SpinTemperatureBox.c`、`IonisationBox.c:164`、`heating_helper_progs.c`）；等价于 Python 端 $10^{F\_STAR10}\cdot 10^{F\_ESC10}\cdot {\rm POP2\_ION}$（`global_evolution.py`，那里读到的仍是 log10 原始值）。`F_STAR10`/`F_ESC10` 在 Python 层以 log10 存储，由 `logtransformer`（`inputs.py`）转成线性后才进入 C 结构体。

于是任意质量处 $\zeta(M) = \zeta_{10} \cdot f_{\rm rel}(M)$：在基准质量 $M_{\rm piv}$ 处退化为与方式 1 同构的单一常数 $\zeta_{10}$，其余质量按形状缩放。**全局平均电离历史不再逐点积分**，直接用 $Q_{\rm HI} = 1 - \frac{{\rm ION\_EFF\_FACTOR}\cdot n_{\rm ion} + {\rm ION\_EFF\_FACTOR\_MINI}\cdot n_{\rm ion,mini}}{1-x_e}$（`SpinTemperatureBox.c`），这正是"全局均值归一"一词的来源。若 `USE_MINI_HALOS`，mini-halos 用第二组基准 $F\_STAR7\_MINI \cdot F\_ESC7\_MINI \cdot {\rm POP3\_ION}$。

**方式 3（逐晕，`SOURCE_MODEL≥2`）的逻辑**：见 §8。`lagrangian_source_grids = (SOURCE_MODEL > 1)`（`IonisationBox.c`），源网格按 Lagrangian 方式离散化为晕样本，每个晕独立调用 scaling 关系得 $f_\star(M), f_{\rm esc}(M)$（§8.3）后逐晕累加产额，保留 Poisson 散粒噪声；全局 $Q_{\rm HI}$ 仍用期望值（`EvaluateNionTs`）。

---

## 3. 两条计算路径

核心公式可以用两种策略实现：

|      | Path A（HMF 积分）        | Path B（离散采样）      |
| ---- | ------------------------- | ----------------------- |
| 用途 | 全局均值 + 子格点条件积分 | 大质量晕的 Poisson 抽样 |
| 方法 | GSL 数值积分              | 条件 HMF 逆 CDF 抽样    |
| 优势 | 精确期望值                | 保留 Poisson 散粒噪声   |
| 代价 | 丢失离散涨落              | 每晕一次 scaling 调用   |

**分工逻辑**：大质量晕数量少但每个贡献大 → Path B 保留 Poisson 涨落才准确；小质量晕数量多 → Path A 积分避免逐晕开销。

质量函数分两种：

- **无条件 HMF**：$\sigma(M)$ 取全局平均，计算宇宙平均电离历史
- **条件 HMF**：改用格点密度 $\delta$ 和相应 $\sigma(M|\delta,R)$，计算该格点内的晕分布

---

## 4. 质量阈值

决定哪些质量的晕纳入计算。ACG/MCG 的质量界限不是固定数，而是红移和局部环境的函数。

### 4.1 从维里温度到晕质量

统一转换函数（`cosmology.c:671`）：

$$
M(T_{\rm vir}, z) = \frac{7030.97}{h} \cdot \sqrt{\frac{\Omega_m(z)}{\Omega_{m,0} \cdot \Delta_c(z)}} \cdot \left(\frac{T}{\mu \cdot (1+z)}\right)^{3/2}
$$

### 4.2 ACG：$T=10^4$ K 原子冷却线

$$
M_{\rm acg}(z) = {\rm TtoM}(z, T{=}10^4{\rm K}, \mu{=}0.59)
$$

代码：`thermochem.c:278`。物理：$T>10^4$ K 时 Lyα 冷却打开，恒星形成模式从 Pop III 过渡到 Pop II。

### 4.3 MCG：LW 反馈 + 相对速度

MCG 靠 $\rm H_2$ 冷却，$\rm H_2$ 丰度极易被外部 LW 辐射光解离，同时 DM-重子相对速度 $v_{\rm cb}$ 阻碍气体聚集。$M_{\rm crit}$ 因此是 **红移 + 局部环境** 的函数：

$$
M_{\rm crit}(z, J_{\rm LW}, v_{\rm cb}) = \underbrace{3.314\times10^7 \cdot (1+z)^{-1.5}}_{\text{Fialkov+12 基线}} \times \underbrace{(1 + A_{\rm LW} \cdot J_{\rm LW}^{B_{\rm LW}})}_{\text{LW 抑制}} \times \underbrace{\left(1 + A_{\rm VCB} \cdot \frac{v_{\rm cb}}{\sigma_{\rm vcb}}\right)^{B_{\rm VCB}}}_{\text{VCB 抑制}}
$$

默认 $A_{\rm LW}{=}2.0, B_{\rm LW}{=}0.6, A_{\rm VCB}{=}1.0, B_{\rm VCB}{=}1.8$。代码：`thermochem.c:282`。

**$M_{\rm crit}$ 不是全局常数**——它随 $J_{\rm LW}({\bf x})$ 和 $v_{\rm cb}({\bf x})$ 逐格点变化。这意味着 Low-Mass 星系产生的 LW 辐射会反过来抑制附近其他 minihalo 的形成——这是 21cmFAST 中 LW 反馈闭环的核心机制（§9 给出完整闭环流程）。

### 4.4 积分区间（硬边界）与翻转质量（软截断）

§4.1–4.3 推导的是**物理截断质量**，它们进入被积函数后表现为指数软截断（§6.1）；

**4.4.1 硬边界：GSL 积分上下限**

积分变量为 $\ln M$，区间为 $[\ln M_{\min}^{\rm eff},\ \ln M_{\max}]$。上限是固定常量：

$$
M_{\max} = 10^{16}\,M_\odot \qquad (\texttt{hmf.h:11})
$$

高质量端 HMF 指数下降，$10^{16}\,M_\odot$ 之上贡献可忽略，故写死。

下限 `Mmin = minimum_source_mass(z, xray)` 按优先级三分支：

| 分支                | $M_{\min}$                                                                                                                                          | 触发条件                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| ① mini-halos       | $10^{5}\,M_\odot$（`M_MIN_INTEGRAL`）                                                                                                             | `USE_MINI_HALOS=True`，覆盖其余选项 |
| ② 手动指定         | $M_{\rm TURN}$（默认 $10^{8.7}$）                                                                                                                 | `M_MIN_in_Mass=True`                |
| ③ 默认（维里温度） | $M_{\min}(z) = {\rm TtoM}\!\left(z,\ T_{\rm vir}{=}10^{4.69897}\,{\rm K},\ \mu\right)$，$\mu = 1.22\ (T_{\rm vir}{<}10^4\,{\rm K})$，否则 $0.6$ | 其余情况                              |

得到 $M_{\min}$ 后再乘一个缩放因子（`hmf.c:1263`）：

$$
M_{\min}^{\rm eff} = \frac{M_{\min}}{\rm min\_factor},\qquad
{\rm min\_factor} = \begin{cases} 50, & {\rm SOURCE\_MODEL}>0 \ \wedge\ \neg{\rm USE\_MINI\_HALOS}\\[2pt] 1, & \text{其他} \end{cases}
$$

即**方式 2 与方式 3**把下限再**下探 50 倍**，其余情况硬切。注意"其余"只剩两类：方式 1（${\rm SOURCE\_MODEL}=0$）与开 mini-halos。原因见 4.4.4。

> **易错点：方式 3 的下界与方式 2 完全相同。** 方式编号为 ${\rm SOURCE\_MODEL}=0/1/\ge2$，前两者是方式 1、方式 2，方式 3 取 $\ge2$——**三者都满足表中的 ${\rm SOURCE\_MODEL}>0$**，故方式 3 同样拿到 $\rm min\_factor=50$。代码上 `HaloBox.c:608` 是**无条件**调用 `minimum_source_mass(redshift, false)`，**不按 `SOURCE_MODEL` 分支**，方式 2 与方式 3 因此共用同一个 $M_{\min}$。真正按 `SOURCE_MODEL` 分支的是**上限**（`HaloBox.c:633-640`）：$=3$ 取 ${\rm RtoM}(l\cdot{\rm BOX\_LEN}/{\rm DIM})$（格子尺度），$=4$ 取 `SAMPLER_MIN_MASS`，其余取 $10^{16}$——与下界无关。

**方式 1 与"开 mini-halos"不是同一件事。** ${\rm SOURCE\_MODEL}$ 与 ${\rm USE\_MINI\_HALOS}$ 是两根独立的轴——前者管 $\zeta$ 的参数化形式，后者管源里要不要算 MCG。上表判据里的 $\neg{\rm USE\_MINI\_HALOS}$ 读作"**不开** mini-halos"，它**不是**"其他"分支的条件。把两种取值列全：

| ${\rm SOURCE\_MODEL}$ | ${\rm USE\_MINI\_HALOS}$ | 合法？        | ${\rm min\_factor}$ |
| :-------------------- | :----------------------- | :------------ | :------------------ |
| $0$（方式 1）         | `False`                  | ✓             | 1                   |
| $0$（方式 1）         | `True`                   | **✗ 报错**    | —                   |
| $1$（方式 2）         | `False`                  | ✓             | **50**              |
| $1$（方式 2）         | `True`                   | ✓             | 1                   |
| $\ge 2$（方式 3/4）   | `False`                  | ✓             | **50**              |
| $\ge 2$（方式 3/4）   | `True`                   | ✓             | 1                   |

两种条件在**合法**参数空间里互斥——校验规则禁止 ${\rm SOURCE\_MODEL}=0$ 与 ${\rm USE\_MINI\_HALOS}=\text{True}$ 同时出现（`wrapper/inputs.py:1622-1625` 直接抛 `ValueError`；C 侧另有两道兜底：`IonisationBox.c:166-169` 把 mini 分量强制归零，`SpinTemperatureBox.c:975` 注明 "no mini-halos when SOURCE_MODEL=0"）。但互斥不等于同义，这不是等价关系，而是**单向蕴含**：

$$
{\rm SOURCE\_MODEL}=0 \;\Longrightarrow\; \neg{\rm USE\_MINI\_HALOS},\qquad \text{反向不成立}
$$

即"不开 mini-halos" $\ne$ 方式 1：**方式 2/3 不开 mini-halos 才是拿到 50 倍的主力情形**。若把两者读成同义，就会再次掉进"方式 3 不需要下探 50 倍"的坑（见上一条易错点）。

**4.4.2 三个问题**

**(a) 开 mini-halos 时，下限为什么是 $10^5\,M_\odot$？**

$10^5$ 是硬编码常量 `M_MIN_INTEGRAL`（`hmf.h:10`），**不是**由某条温度线算出的物理质量，而是量级上对应"高红移端 $\rm H_2$ 分子冷却所需最低 mini-halo 质量"的数值下限。

$\rm H_2$ 冷却要求 $T_{\rm vir}\gtrsim 400\text{-}600\,{\rm K}$，用 §4.1 的 TtoM 换算（$z{=}20$）：

$$
M(T_{\rm vir}{=}600\,{\rm K},\, z{=}20) = \frac{7030.97}{h}\sqrt{\frac{\Omega_m(z)}{\Omega_{m,0}\,\Delta_c}}\left(\frac{600}{\mu(1{+}z)}\right)^{3/2} \approx 10^5\,M_\odot
$$

同时 §4.3 的 MCG 临界质量基线在最高红移处取最小值：

$$
M_{\rm crit}(z{=}30) \approx 3.3\times10^7 \cdot 31^{-1.5} \approx 2\times10^5\,M_\odot
$$

故 $10^5$ 比 $M_{\rm crit}$ 的最小可能值还低，是**保守下限**：保证 MCG 积分区间 $[10^5,\, M_{\rm acg}]$ 被完整覆盖，再由软截断 $e^{-M_{\rm crit}/M}$（§4.4.3）在区间内压掉 $M<M_{\rm crit}$ 的部分。

注意：开 mini-halos 时 `min_factor=1`（`hmf.c:1265-1266`），即 $10^5$ 是绝对硬切、不再下探。原因有二：① 下限已低于 $M_{\rm crit}$ 的量级，继续下探收益极小；② MCG 被积函数有双重指数 $e^{-M_{\rm crit}/M}\cdot e^{-M/M_{\rm acg}}$（`hmf.c:403`），衰减比 ACG 的单指数更陡，尾部天然可忽略。

**(b) 不开 mini-halos 时，$M_{\rm TURN}$ 为什么默认 8.7？**

$8.7$ 是**自由参数的默认值**（`wrapper/inputs.py:1308-1312`，log10 单位），不是硬编码常量：

$$
M_{\rm TURN} = 10^{8.7} \approx 5\times10^8\,M_\odot
$$

物理含义：**ACG 星系恒星形成被反馈（SN 爆发、光加热）抑制的特征质量**——$M<M_{\rm TURN}$ 的小晕气体被吹走/加热，无法有效形成恒星。默认值来自高红移（$z\approx6\text{-}10$）UV 光度函数的观测拟合（Park+2019 等）。

它身兼两职：

- **主角色——软截断**：`mturn_a_nofb = M_TURN`（所有质量依赖模式，`scaling_relations.c:80`），即 §4.4.3 表中 $M_{\rm turn,acg}$ 的默认来源；
- **次角色——积分下限**：仅 `M_MIN_in_Mass=True` 时兼作硬边界（本表分支②）。

与 $M_{\rm acg}$、$M_{\rm crit}$ 的根本区别：后两者由温度物理**算出来**（$10^4\,{\rm K}$ 原子冷却线、$J_{\rm LW}$/$v_{\rm cb}$ 反馈），$M_{\rm TURN}$ 是**用户可调的自由参数**。

**(c) 分支②（`M_MIN_in_Mass`）与分支③（默认）的物理对比**

两者描述**同一件物理**——"低于某个尺度的小晕不产星"——只是参数化方式不同：

|              | ②`M_MIN_in_Mass=True`                                                                                       | ③ 默认                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 下限来源     | $M_{\min} = M_{\rm TURN}$（直接指定质量）                                                                    | $M_{\min} = {\rm TtoM}(z,\, T_{\rm vir,min},\, \mu)$（温度→质量）                                                |
| 物理图像     | 已知明确的质量截断（如解析模型标定），不想绕道温度                                                             | 恒星形成要求气体达到最低维里温度$T_{\rm vir,min}=10^{4.69897}\approx5\times10^4\,{\rm K}$（Mesinger+2011 参数化） |
| 红移依赖     | 与$z$ 无关（固定质量）                           | 随$z$ 自适应：同一 $T_{\rm vir}$ 在高红移对应更低质量 |                                                                                                                     |
| $\mu$ 因子 | 无                                                                                                             | $\mu=1.22$（中性 IGM）/ $0.6$（电离 IGM）                                                                       |

分支③的 $\mu$ 选择逻辑（`hmf.c:1276-1278`）：$T_{\rm vir,min}<10^4\,{\rm K}$ 时气体以中性 H 为主（$\mu=1.22$）；$\ge10^4\,{\rm K}$ 时 H 电离（$\mu=0.6$）——电离使同温度下对应质量更低。

两者数值上互相印证：默认参数下分支③在 $z\approx10$ 给出 $M_{\min}\approx {\rm TtoM}(10^{4.69897}\,{\rm K})\approx5\times10^8\,M_\odot$，恰与 $M_{\rm TURN}=10^{8.7}$ 同一量级——说明两种写法表达的是同一条物理截断。历史注释（`hmf.c:1271-1272`）亦指出分支②与③曾因"是否除以 min_factor"不一致而存在已知偏差。

**4.4.3 软截断：翻转质量在区间内的角色**

ACG/MCG 阈值**不是积分端点**，而是被积函数内部的指数因子（`hmf.c:389-404`）：

$$
\frac{{\rm d}N_{\rm ion}^{\rm Pop\,II}}{{\rm d}\ln M} \;\propto\; \exp\!\left(-\frac{M_{\rm turn,acg}}{M}\right) \qquad\qquad
\frac{{\rm d}N_{\rm ion}^{\rm Pop\,III}}{{\rm d}\ln M} \;\propto\; \exp\!\left(-\frac{M_{\rm turn,mcg}}{M} - \frac{M}{M_{\rm acg}}\right)
$$

| 参数                 | 定义                                                                                                                                                                                                                | 物理                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| $M_{\rm turn,acg}$ | `M_TURN`（默认 $10^{8.7}$）；`USE_MINI_HALOS` 时钳为 $\max\!\big(M_{\rm acg}(z),\, M_{\rm TURN}\big)$（`scaling_relations.c:79-82`） | 低质量端软截断：$M\ll M_{\rm turn,acg}$ 时 Pop II 星形成指数归零 |                                                  |
| $M_{\rm turn,mcg}$ | $M_{\rm crit}(z, J_{\rm LW}, v_{\rm cb})$（§4.3）                                                                                                                                                                | 低质量端软截断：LW 光解离 + 相对速度抑制 Pop III |
| $M_{\rm acg}$      | ${\rm TtoM}(z, 10^4\,{\rm K}, 0.59)$（§4.2）                                                                                                                                                                     | 高质量端衰减：超过原子冷却线后 Pop III 关闭      |

**4.4.4 为什么下限要低于翻转点**

软截断 $e^{-M_{\rm turn}/M}$ 在 $\ln M$ 坐标下衰减比直觉慢，要低到 $M_{\rm turn}$ 以下一个量级以上才真正归零：

$$
e^{-1} \approx 0.37\ \ (M{=}M_{\rm turn}), \qquad
e^{-10} \approx 4.5\times10^{-5}\ \ (M{=}M_{\rm turn}/10), \qquad
e^{-50} \approx 2\times10^{-22}\ \ (M{=}M_{\rm turn}/50).
$$

而低质量端 HMF 在 ${\rm d}\ln M$ 权重下单调上升（PS 近似 ${\rm d}n/{\rm d}\ln M\propto M^{-0.68}$，向 $M\to0$ 发散——截断正是防止 $f_{\rm coll}$ 发散的关键）。被积函数是"上升的 HMF × 衰减的软截断"，峰值位于

$$
M_{\rm peak} \approx \frac{M_{\rm turn}}{0.68} \approx 1.5\,M_{\rm turn},
$$

即有效积分区间横跨 $M_{\rm turn}$ 两侧。若把下限硬切在 $M_{\rm turn}$（min_factor=1 的情形），$M<M_{\rm turn}$ 一侧的贡献（约占总量的 $\gamma(0.68,1)/\Gamma(0.68)\sim 0.7$，$\gamma,\Gamma$ 为不完全/完全伽马函数）被一刀切掉，$N_{\rm ion}$ 系统性偏低。方式 2 取 $M_{\min}^{\rm eff}=M_{\min}/50$ 后，下限处贡献 $\sim e^{-50}$，GSL 结果与下限取法无关（数值收敛）。

> **结论**：软截断负责"物理上压低低质量端"，硬下限只负责"数值上让尾部可忽略"，两者解耦。**方式 2 与方式 3 共用同一套低质量端被积函数**（同一个 `minimum_source_mass`、同一个 `set_fixed_grids` → `Nion_General`，同样含 $e^{-M_{\rm turn}/M}$），故**两者都必须**下探 50 倍以覆盖尾部；它们的差别只在积分**上限**（见 4.4.1 注）。
>
> 方式 1（常量 $\zeta$）则走完全不同的路径：`IonisationBox.c:501-505` 用的是 `Fcoll_General(z, lnMmin, lnMmax)`，**被积函数里根本没有 $e^{-M_{\rm turn}/M}$**（对比同函数上一分支的 `Nion_General(..., mturn_acg, ...)`）。它是质量加权的 $M\,{\rm d}n/{\rm d}\ln M$，低质量端自然衰减归零，**没有慢衰减的指数尾巴需要捞**——这才是它可硬切（$\rm min\_factor=1$）的真正原因。

**4.4.5 格点依赖与易混淆量**

- **Path A**：区间 $[\ln M_{\min}^{\rm eff},\ \ln 10^{16}]$ 只依赖 $z$，全网格共用；`sigma_minmass = σ_z0(M_min)`（`IonisationBox.c:198`）把下限质量对应的 σ 传给条件 HMF，衔接"区间下限"与 excursion set。
- **Path B / 插值表**：翻转质量按格点密度存储为 `log10_mturns_acg/mcg`（`integral_wrappers.c:266-283`），因为条件 HMF 中 $M_{\rm turn}$ 随局部 $\delta$ 变化——区间是全局的，截断是局部的。
- **易混淆量**：`Mlim_Fstar`/`Mlim_Fesc`（`scaling_relations.c:90-93`）解的是 $f_\star(M)=1$/$f_{\rm esc}(M)=1$ 的质量，用于幂律饱和 clamp，**不是**积分限。

---

## 5. 标度关系（Scaling Relations）

现在填 $f_\star(M)$ 和 $f_{\rm esc}(M)$ 的具体函数形式。代码中所有 `scaling_*` 函数返回 **相对值** $f_{\rm rel}(M)=f(M)/f(M_{\rm piv})$，绝对值在调用方最后乘。

### 5.1 单幂律（Single Power-Law）

最基础的形式，也是 MCG 和大部分参数使用的形式：

| 函数                      | 算式                                       | 用在哪                                 |
| ------------------------- | ------------------------------------------ | -------------------------------------- |
| `scaling_single_PL`     | $(M/M_{\rm piv})^\alpha$                 | Path B 调用                            |
| `log_scaling_single_PL` | $\alpha \cdot (\ln M - \ln M_{\rm piv})$ | Path A 调用（对数空间加法，省`pow`） |

**pivot 质量**：ACG 取 $10^{10}M_\odot$，MCG 取 $10^7M_\odot$。两个族群冷却物理完全不同，pivot 必须放在各自典型质量附近才有局部解释力。

### 5.2 带饱和截断（PL with Saturation）

幂律向高质量方向无限增长会突破 $f_\star \le 1$。低质量方向同理。解决方案：超出 $M_{\rm lim}$ 后 clamp 到常数值。

函数 `scaling_PL_limit` / `log_scaling_PL_limit`，用法与单幂律一致，仅多了饱和判断。

### 5.3 双幂律（Double Power-Law）

仅 ACG $f_\star$ 使用、仅 Path B 走这条。在转折质量 $M_{\rm hi}$ 处从 $\alpha_{\rm lo}$ 平滑过渡到 $\alpha_{\rm hi}$（$\alpha_{\rm hi} < \alpha_{\rm lo}$，即高质端下降更快）：

$$
\boxed{f_{\rm rel}(M) = \frac{{\rm pivot\_ratio}}{(M/M_{\rm hi})^{-\alpha_{\rm lo}} + (M/M_{\rm hi})^{-\alpha_{\rm hi}}}}
$$

**物理溯源**：$\gtrsim 10^{11}M_\odot$ 时 AGN 反馈、维里激波加热打破自相似星际介质模型，$f_\star$ 下降更快。

**激活条件**：`USE_UPPER_STELLAR_TURNOVER=True` 且 $\alpha_\star > \alpha_{\rm upper}$ 时走双幂律，否则回退到 §5.1 单幂律。两个默认值（`True`, $0.5 > -0.6$）均满足，因此**默认启用**。

**自由参数**（用户指定，全部在 `AstroParams`）：

| 参数                | 字段                             | 默认值                 | 含义             |
| ------------------- | -------------------------------- | ---------------------- | ---------------- |
| $\alpha_{\rm lo}$ | `ALPHA_STAR`                   | 0.5                    | 低质量端幂律指数 |
| $\alpha_{\rm hi}$ | `UPPER_STELLAR_TURNOVER_INDEX` | -0.6                   | 高质量端幂律指数 |
| $M_{\rm hi}$      | `UPPER_STELLAR_TURNOVER_MASS`  | $10^{11.447}M_\odot$ | 双幂律转折质量   |

> **注意**：$M_{\rm hi}$ 不是离散采样的质量下限。采样下限是 $M_{\rm min}={\rm SAMPLER\\_MIN\\_MASS}/{\rm SAMPLER\\_BUFFER\\_FACTOR}$（§4.1），默认 $10^8/2=5\times10^7 M_\odot$。$M_{\rm hi}$ 是 $f_\star$ 高质端形状的转折点，两个参数在不同层级，互不干扰。

**pivot_ratio** 不是自由参数，由上述三者自动算出（`scaling_relations.c:50-51`）：

$$
\boxed{{\rm pivot\_ratio} \equiv \left(\frac{M_{\rm hi}}{10^{10}}\right)^{\alpha_{\rm lo}} + \left(\frac{M_{\rm hi}}{10^{10}}\right)^{\alpha_{\rm hi}}}
$$

这正是分母在 $M = 10^{10}M_\odot$（ACG 标准 pivot）处的值，代入公式可得：

$$
f_{\rm rel}(10^{10}) = \frac{\rm pivot\_ratio}{(M_{\rm hi}/10^{10})^{\alpha_{\rm lo}} + (M_{\rm hi}/10^{10})^{\alpha_{\rm hi}}} = \frac{\rm pivot\_ratio}{\rm pivot\_ratio} = 1
$$

这样 $f_\star(10^{10}M_\odot) = {\tt F\\_STAR10}$ 恒成立——**双幂律只管高质端怎么弯，不碰 pivot 处的归一化**。代码中预计算 `pivot_ratio` 也是为了避免每次评估分母时多做两次 `pow()` 调用。

### 5.4 指数截断

幂律描述光滑趋势，指数截断描述**阈值型反馈**（如 SN 吹走小晕气体）。两者在代码中独立——`scaling_*` 只负责幂律部分，截断在调用方加乘：

| 截断项                        | 物理来源               | 施加位置     |
| ----------------------------- | ---------------------- | ------------ |
| $e^{-M_{\rm turn}/M}$ (ACG) | SN 反馈 + 光致加热小晕 | 低质量端衰减 |
| $e^{-M_{\rm turn}/M}$ (MCG) | 同上 + LW + VCB        | 低质量端衰减 |
| $e^{-M/M_{\rm acg}}$ (MCG)  | MCG → ACG 过渡        | 高质量端衰减 |

### 5.5 调度路径一览

标度关系是前几章各概念的**汇合点**——质量阈值（§4）决定了截断位置，两条路径（§3）决定了调用哪个函数版本：

```
Path A（积分）：nion_fraction ──→ log_scaling_PL_limit
Path B（采样）：get_halo_stellarmass ──┬─ ACG f_star → scaling_double_PL 或 scaling_single_PL
                                       └─ MCG f_star → scaling_single_PL
```

Path A 全部走对数版幂律，因为积分核要求标度关系能以 $\alpha(\ln M-\ln M_{\rm piv})$ 的加法形式进入 `exp()`；双幂律的分母含 $M$ 的非多项式项，无法对数化，所以仅 Path B 能用。

---

## 6. 积分引擎

标度关系（§5）和质量函数（§3）都具备了，现在**组装成被积函数**并送入 GSL 积分器。

### 6.1 被积函数：HMF × 标度关系

核心公式（§2）的被积函数由两部分拼成：

- **质量函数部分** — `mf_integrand`，即 $dn/d\ln M$，由宇宙学决定有多少晕
- **标度关系部分** — `nion_fraction`，即 $M \cdot f_\star(M) \cdot f_{\rm esc}(M)$，由 §5 的幂律+截断决定

代码中先分别包装成函数指针，再相乘组装。$2\times2=4$ 种组合对应以下调用：

```
                            HMF 部分              标度关系部分
                   ─────────────────────────────────────────────────────────────
  u_nion_integrand       = u_mf_integrand      × nion_fraction       (ACG, 无条件)
  u_nion_integrand_mini  = u_mf_integrand      × nion_fraction_mini  (MCG, 无条件)
  c_nion_integrand       = c_mf_integrand      × nion_fraction       (ACG, 条件)
  c_nion_integrand_mini  = c_mf_integrand      × nion_fraction_mini  (MCG, 条件)
```

**前缀命名规则**：

- `u_` = 无条件（unconditional），函数签名 `f(lnM, params)` — 用全局 σ(M)
- `c_` = 条件（conditional），函数签名 `f(lnM, params)` — 额外含格点密度 δ 的修正
- `_mini` 后缀 = MCG 版本，比 ACG 多一道 $e^{-M/M_{\rm acg}}$ 截断和 LW 反馈对 $M_{\rm turn}$ 的修正

举例：`nion_fraction`（`hmf.c:389`）内部把所有标度关系组合进 `exp()` 内，实现：

$$
\texttt{nion\_fraction } \propto \exp\!\Big(\ln f_\star + \ln f_{\rm esc} - \frac{M_{\rm turn}}{M} + \ln M\Big)
$$

MCG 版 `nion_fraction_mini` 额外乘以 $e^{-M/M_{\rm acg}}$，并在 $M_{\rm turn}$ 中纳入 LW 反馈修正。

## 7. 参数初始化

在进入积分或采样之前，每一步红移需要把 Python 参数写入 C 结构体（`set_scaling_constants`，`scaling_relations.c:36`）：

| 组             | 关键变量                       | Python 参数                         |
| -------------- | ------------------------------ | ----------------------------------- |
| ACG$f_\star$ | `fstar_10, alpha_star`       | `F_STAR10, ALPHA_STAR`            |
| MCG$f_\star$ | `fstar_7, alpha_star_mini`   | `F_STAR7_MINI, ALPHA_STAR_MINI`   |
| 逃逸率         | `fesc_10, fesc_7, alpha_esc` | `F_ESC10, F_ESC7_MINI, ALPHA_ESC` |
| 高质量端反馈   | `alpha_upper, pivot_upper`   | `ALPHA_STAR_HIGH, M_TURNOVER`     |
| 光子产率       | `pop2_ion, pop3_ion`         | `N_ION_POP2, N_ION_POP3`          |
| 质量截断       | `mturn_a_nofb, mturn_m_nofb` | 来自温度阈值函数计算                |
| 饱和限         | `Mlim_Fstar, Mlim_Fesc, ...` | 二分法预求解                        |

启用 MCG 时 `mturn_a_nofb` 被 clamp 到 `max(acg_thresh, M_TURN)`，避免 ACG 截断侵入 MCG 质量区间。

---

## 8. 离散采样（Path B）

Path A（§6）用 GSL 积分得到期望值，精确但不保留 Poisson 噪声。大质量晕稀少且贡献大，需要 Path B —— 把格点视为有限体积 patch，用条件质量函数抽样出离散晕。

> **混合实现**：实际代码中 `ComputeHaloBox`（`HaloBox.c:608-644`）把两种路径合并进同一个源网格，而不是二选一：
>
> - **低质量端** $[M_{\min},\ M_{\max}^{\rm int}]$：`set_fixed_grids` 做 Path A 积分（期望值，`HaloBox.c:641-644`）；
> - **大质量端** $>M_{\max}^{\rm int}$：`sum_halos_onto_grid` 从晕表做 Path B 离散采样（`HaloBox.c:628-631`）。
>
> 积分上限 $M_{\max}^{\rm int}$ 依 `SOURCE_MODEL` 而定（`HaloBox.c:633-640`）：
>
> | `SOURCE_MODEL`       | $M_{\max}^{\rm int}$                | 含义                     |
> | ---------------------- | ------------------------------------- | ------------------------ |
> | `=4`（CHMF-SAMPLER） | `SAMPLER_MIN_MASS`                  | 低于采样下限的晕全部积分 |
> | `=3`（DEXM-ESF）     | $M(R_{\rm cell})$，格点半径对应质量 | 积分到格点尺度为止       |
> | 其余（含`=2`）       | $10^{16}M_\odot$                    | 纯积分，无采样部分       |
>
> 即"低质量晕积分、大质量晕采样"的分界线由 `SAMPLER_MIN_MASS`（或格点尺度）控制；§5.3 所述"采样下限 $M_{\min}={\rm SAMPLER\_MIN\_MASS}/{\rm SAMPLER\_BUFFER\_FACTOR}$"正是这条分界线的缓冲版本。

### 8.1 条件质量函数

先定义 **格点暗物质质量**（`Stochasticity.c:142`）：

$$
M_{\rm cond} \equiv \rho_{\rm crit,0} \, \Omega_m \, \frac{V_{\rm sim}}{N_{\rm pixels}}
$$

该格点的 Lagrangian 体积 $V_{\rm cell} = M_{\rm cond}/\bar{\rho}$。

代码中 `conditional_hmf`（即 `dNdM_conditional_EPS`，`hmf.c:285`）**不是**标准宇宙学记号下的 $dn/d\ln M$，而是**除以父质量的版本**：

$$
dNdM_{\rm conditional} \equiv \frac{1}{M_{\rm cond}} \cdot \frac{dn}{d\ln M}\Big|_\delta \qquad (\text{量纲 } [M_\odot^{-1}])
$$

因此对 $\ln M$ 积分后得到的是"每单位父质量的晕数"（$[M_\odot^{-1}]$），必须乘回 $M_{\rm cond}$ 才得到格点内的期望晕数：

**期望晕数**：

$$
\boxed{\langle N \rangle = M_{\rm cond} \cdot \int_{\ln M_{\rm min}}^{\ln M_{\rm cond}} dNdM_{\rm conditional}(\ln M | \delta) \; d\ln M}
$$

**量纲验算**（逐行对应代码）：

| 步骤                                      | 代码位置                         |        量纲        |
| ----------------------------------------- | -------------------------------- | :-----------------: |
| `dNdM_conditional_EPS` 返回值           | `hmf.c:296`                    | $[M_\odot^{-1}]$ |
| $\int dNdM_{\rm conditional} \; d\ln M$ | `IntegratedNdM`, `hmf.c:828` | $[M_\odot^{-1}]$ |
| `Nhalo_Conditional` 返回值              | `hmf.c:973`                    | $[M_\odot^{-1}]$ |
| `expected_N = n_exp * M_cond`           | `Stochasticity.c:210`          | **无量纲** ✓ |

**边界交叉验证**：$\delta > 0.99\delta_c$ 时 `Nhalo_Conditional` 直接返回 `1.0/M_cond`（`hmf.c:968`），则 $\langle N \rangle = (1/M_{\rm cond}) \times M_{\rm cond} = 1$，量纲和物理含义（全塌缩 → 恰好 1 个晕）同时闭合 ✓。

特殊情况：

| 条件                            | $\langle N \rangle$ | 含义                   |
| ------------------------------- | :-------------------: | ---------------------- |
| $\delta > 0.99\delta_c$       |           1           | 全塌缩                 |
| $\delta \le \delta_{\rm min}$ |           0           | 空洞                   |
| $M_{\rm cond} < M_{\rm min}$  |           0           | 格点太小，装不下最小晕 |

代码调用链：`set_consts_cond` → `EvaluateNhalo` → `Nhalo_Conditional` → `IntegratedNdM`。

### 8.2 Poisson 抽样

1. 抽晕数：$N \sim {\rm Poisson}(\langle N \rangle)$
2. 对每个晕抽质量：$M_i = F^{-1}(U_i | \delta) \cdot M_{\rm cond}$，其中 $F$ 是条件 CDF，$U_i \sim U(0,1)$

$F^{-1}$ 通过预建插值查找表实现（`initialise_dNdM_inverse_table`）。

### 8.3 单晕恒星质量

从抽出的晕质量 $M$，逐晕计算（`scaling_relations.c:311-359`）：

**对数正态 scatter**（偏差修正 $-\sigma_\star^2/2$ 保证路径间 SFRD 均值一致）：

$$
f_\star(M) = \overline{f_\star}(M) \cdot \exp\!\big(r \cdot \sigma_\star - \tfrac{\sigma_\star^2}{2}\big),\qquad r \sim \mathcal{N}(0,1)
$$

**ACG**：

$$
f_\star^{\rm ACG}(M) = \min\!\Big(1,\; F_{\star}^{10} \cdot f_{\rm rel}^{\rm ACG}(M) \cdot e^{-M_{\rm turn}^{\rm acg}/M + r\sigma_\star - \sigma_\star^2/2}\Big)
$$

$$
M_\star^{\rm ACG} = f_\star^{\rm ACG} \cdot M \cdot \tfrac{\Omega_b}{\Omega_m}
$$

**MCG**：

$$
f_\star^{\rm MCG}(M) = \min\!\Big(1,\; F_{\star}^{7} \cdot (\tfrac{M}{10^7})^{\alpha_{\rm mini}} \cdot e^{-M_{\rm turn}^{\rm mcg}/M - M/M_{\rm acg} + r\sigma_\star - \sigma_\star^2/2}\Big)
$$

$$
M_\star^{\rm MCG} = f_\star^{\rm MCG} \cdot M \cdot \tfrac{\Omega_b}{\Omega_m}
$$

单个晕的总 $M_\star = M_\star^{\rm ACG} + M_\star^{\rm MCG}$。

### 8.4 格点 SFRD

汇总该格点所有 $N$ 个抽出的晕：

$$
\boxed{{\rm SFRD}_{\rm cell} = \frac{\sum_{i=1}^{N} M_{\star,i} / t_*}{V_{\rm cell}}}
$$

其中 $V_{\rm cell} = M_{\rm cond}/\bar{\rho}$，$t_*$ 为恒星形成的特征时标。

---

## 9. 可能要修改的位置（备用）

| 修改目标                             | 文件                              | 位置                                                                  |
| ------------------------------------ | --------------------------------- | --------------------------------------------------------------------- |
| LW 反馈$A_{\rm LW}, B_{\rm LW}$    | `thermochem.c:290`              | 硬编码常量                                                            |
| VCB 反馈$A_{\rm VCB}, B_{\rm VCB}$ | `thermochem.c:292-293`          | 硬编码常量                                                            |
| Fialkov+12 基线系数                  | `thermochem.c:289`              | 硬编码常量                                                            |
| MCG$f_\star$ 归一化                | Python 参数`F_STAR7_MINI`       | →`scaling_relations.c:53`                                          |
| MCG 幂律指数                         | Python 参数`ALPHA_STAR_MINI`    | →`scaling_relations.c:54`                                          |
| ACG 温度阈值                         | `thermochem.c:278`              | `1e4` K                                                             |
| 禁用 MCG                             | Python:`USE_MINI_HALOS = False` | —                                                                    |
| MCG pivot 质量 ($10^7$)            | 3 处                              | `hmf.c:399`, `scaling_relations.c:354`, `set_scaling_constants` |


---

# 第二编 · 调用：一次红移步的数据流

> 原文件：`ACG_MCG_dataflow.md` · 《ACG/MCG 端到端数据流》

> 本文档是《ACG/MCG 实现手册》（`ACG_MCG_manual.md`）的**调用链版**。两本手册的分工：
>
> - **`ACG_MCG_manual.md` = 概念图**：按"层"讲每个物理量/函数**是什么**、公式长什么样（§2 核心公式、§3 两条计算路径、§4 质量阈值、§5 标度关系、§6 积分引擎、§8 离散采样）；
> - **本文档 = 调用图**：按**时间轴**讲一次红移步里**谁调用谁、数据往哪流**。
>
> **与主手册的章节映射**（读本文档时随时回查）：

| 本文档                       | 对应主手册                                              | 主手册讲什么                                       |
| ---------------------------- | ------------------------------------------------------- | -------------------------------------------------- |
| §1 Python 驱动层            | §2、§9                                                | 一次时步顶层调用链；核心公式$\zeta f_{\rm coll}$ |
| §2 ComputeIonizedBox 五阶段 | §3（两条计算路径）                                     | 电离箱内部骨架                                     |
| §3 calculate_fcoll_grid     | **§3（Path A）+ §6（积分引擎）+ §8（Path B）** | 光子预算怎么算                                     |
| §4 find_ionised_regions     | §2.1（ζ 三种处理方式）                                | 电离判据不等式                                     |
| §6 LW 反馈闭环              | §4.3（$M_{\rm crit}$ 模型）                          | 跨步负反馈                                         |
| §7 两模式对比               | §3（Path A vs Path B）                                 | Eulerian vs Lagrangian                             |

> **建议阅读路径**：先读主手册 §1–§3（两类星系、两条计算路径、核心公式 $N_{\rm ion}=\int dn_c\,M f_\star f_{\rm esc}N_\gamma$），再读 §4–§6 看积分边界与标度关系；然后回到本文档，按 §1 → §2 → §3 → §4 走一遍 `ComputeIonizedBox`。**如果在代码里看到 `calculate_fcoll_grid` 却不知道它属于哪——答案在本文档 §2 阶段 B（壳层循环内）与 §3（定位小节）；它在主手册里对应 §3 的 Path A（"用积分还是抽样"这个决策的代码落点）。**

---

## 1. Python 驱动层：一次红移步的调用序列

用户调用 `run_coeval()`（`drivers/coeval.py:632`）→ `generate_coeval()`。前置阶段为每个红移准备好初始条件场和扰动场后，进入红移循环（`_redshift_loop_generator`, `coeval.py:691`）。

对每个红移 $z$（从高到低），调用链如下：

```
[前置：@single_field_func 装饰器]
  Broadcast_struct_global_all()    — 将 Python 参数广播到 C 全局结构体
  _make_wisdoms()                  — 创建 FFTW 计划

步骤 5a: (当 LAGRANGIAN_SOURCE_GRID=True)
  compute_halo_grid()
    → lib.ComputeHaloBox           — 混合源网格：低质量积分 + 大质量离散采样 (HaloBox.c:608-644, 主手册 §8)
      产生: Lagrangian source-grid SFR 场

  说明：ComputeHaloBox 内部不是"全离散采样"——
    • 低质量端 [M_min, M_max_integral]：set_fixed_grids() 逐格点积分期望值 (HaloBox.c:641-644)
    • 大质量端 (> M_max_integral)：sum_halos_onto_grid() 从晕表离散采样 (HaloBox.c:628-631)
    积分上限 M_max_integral 依 SOURCE_MODEL 而定：=4 (CHMF-SAMPLER) 取 SAMPLER_MIN_MASS；
    =3 (DEXM-ESF) 取格点对应质量 RtoM(L_cell)；其余取 M_MAX_INTEGRAL（即纯积分，无采样部分）
    (HaloBox.c:633-640)

步骤 5b: (当 USE_TS_FLUCT=True 且 lagrangian)
  compute_xray_source_field()
    → lib.UpdateXraySourceBox      — 各壳层 X 射线能谱积分
      产生: X 射线能量沉积率场

步骤 5c: (当 USE_TS_FLUCT=True)
  compute_spin_temperature()
    → lib.ComputeTsBox             — Wouthuysen-Field 耦合 + 加热
      产生: 自旋温度场 T_s(x)

步骤 6: (总是执行)
  compute_ionization_field()
    → lib.ComputeIonizedBox        — 核心：电离历史推进
       内部骨架（先给一张全景，详见 §2）：
         阶段 A: 预备 — 拷贝/滤波输入场（§2.1）
         阶段 B: 壳层循环 — 对每个滤波半径 R（从大到小）：
           ├─ copy_filter_transform(R)  平滑各场到尺度 R
           ├─ calculate_fcoll_grid(R)   光子预算 f_coll（§3）★
           └─ find_ionised_regions(R)   电离判据 + 标记（§4）
         阶段 E: 后处理 — 统计量、温度、LW 反馈场（§5）
       其中 ★ = 本文档 §3 的主角，对应主手册 §3 的 Path A

步骤 7: (总是执行)
  brightness_temperature()
    → lib.ComputeBrightnessTemp    — T_s × (1-x_HII) → δT_b
```

> `@single_field_func` 装饰器（`_param_config.py:417`）统一处理缓存检查→参数广播→FFTW 创建→调用实际函数。对每个步骤，如果该场已有缓存则直接跳过。

**本文档余下部分聚焦步骤 6**（`ComputeIonizedBox`），因为它是唯一覆盖主手册 §2–§8 全部理论的落地点。

---

## 2. C 层：ComputeIonizedBox 内部五阶段

`ComputeIonizedBox` 入口（`IonisationBox.c:1492`）按以下骨架执行：

```
阶段 A: 预备 — FFT & 场外滤波
阶段 B: 壳层循环 — 对每个滤波半径 R (从大到小)
  阶段 C: calculate_fcoll_grid  — 每个格点的光子预算
  阶段 D: find_ionised_regions  — 电离判据 + 标记
阶段 E: 后处理 — 统计量、温度赋值、LW 反馈场准备
```

### 2.0 输入来源：本步源场与上一步反馈场的三条通道

`ComputeIonizedBox` 的输入按来源分三条通道，其中 **B、C 两条直接来自上一步**（§1 步骤 5c 的 `ComputeTsBox` 和步骤 6 的上一时步电离箱）——这就是它与「电离光子」「X 射线」关联的入口：

| 通道                                | 场                                                                                                         | 来源                                                                                                                      | 去向                                                                           |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **A. 电离光子（本步源场）**   | `deltax` / `stars_filtered` / `sfr_filtered`                                                         | 本步`ComputeHaloBox`（Lagrangian 混合源网格，§7）或本步密度场 + 本步 scaling constants（Eulerian 现场条件积分，§3.2） | 光子预算$f_{\rm coll}$、$f_{\rm coll,mini}$ → 判据左边（§4.1）           |
| **B. X 射线预电离（上一步）** | `xe_filtered` ← `spin_temp->xray_ionised_fraction`                                                    | 上一步`ComputeTsBox` 的 X 射线加热与次级电离（`IonisationBox.c:1504-1506`）                                           | 判据右边$(1-x_e^{\rm X})$、部分电离扣减（§4.1）                             |
| **C. 电离历史（上一步）**     | `N_rec_filtered` ← `previous_ionize_box->cumulative_recombinations`；`mean_f_coll`；`prev_deltax` | 上一时步电离箱                                                                                                            | 复合因子$1+\bar{n}_{\rm rec}$、$M_{\rm crit}$ 跳变差分修正（§3.1、§4.1） |

**要点澄清：电离光子预算不是跨步传递的，而是本步在壳层循环内重新计算的。** 上一步真正跨步传下来的只有三个量：LW 反馈场（经 `log10_Mturnover` 进入本步 $M_{\rm crit}$，见 §6 闭环）、X 射线预电离份额 $x_e^{\rm X}$（通道 B）、累积复合数（通道 C）。「电离光子」与「X 射线」在本步判据里扮演的角色完全不同：

- **电离光子（EUV，$h\nu>13.6\,$eV）**：被中性 IGM 强吸收，只能靠 $R$ 壳层内的源收集，决定判据左边的**正贡献**——光子预算超过消耗即电离；
- **X 射线（keV，穿透型）**：平均自由程远大于电离光子，在上一步已经把一部分中性氢**预电离**（次级电离），在本步把判据右边的中性份额从 $1$ 降为 $1-x_e^{\rm X}$，等效**降低电离门槛**。它不进入左边。

这两条通道对应 §1 步骤 5b/5c（X 射线源场 → 自旋温度）与步骤 5a（光子源网格）的分工：前者产出的 `xray_ionised_fraction` 在阶段 A 被 `prepare_box_for_filtering` 拷入 `xe_unfiltered`（`IonisationBox.c:1504-1506`），与密度、$M_{\rm crit}$ 一同经受壳层滤波，最终在判据里作为 `xHII_from_xrays` 被消费（`IonisationBox.c:1098`）。

---

### 2.1 阶段 A：预备（`IonisationBox.c:1492-1512`）

进入 `ComputeIonizedBox` 后，首先把**本步需要用到的所有场**做预备滤波 / 拷贝 / 截止：

| 场名                     | 操作                                    | 目的                                                                |
| ------------------------ | --------------------------------------- | ------------------------------------------------------------------- |
| `deltax`               | 拷贝到`deltax_filtered` + 下限 clamp  | 密度场，供后续壳层滤波                                              |
| `prev_deltax`          | 同上                                    | 上前一步的密度，用于 evaluate 在$M_{\rm crit}$ 跳变时的差分修正   |
| `log10_Mturnover`      | 格点值计算 + 拷贝 + clamp               | $M_{\rm crit}$ 场（主手册 §4.3）                                 |
| `log10_Mturnover_MINI` | 同上（MCG 版本）                        | 小质量晕反馈截断场                                                  |
| `stars_filtered`       | Lagrangian 模式：从 HaloBox 拷贝 SFR 场 | 混合产出（低质量积分 + 大质量采样）直接作为源（否则后续用积分重建） |
| `sfr_filtered`         | 同上，SFR 场（供 INHOMO_RECO）          | 非均匀复合修正                                                      |
| `N_rec_filtered`       | 当`filter_recombinations` 时 clamp≥0 | 复合数场                                                            |
| `xe_filtered`          | 当`USE_TS_FLUCT` 时 clamp∈[0,0.999]  | 自由电子丰度场                                                      |

---

### 2.2 阶段 B：壳层循环（`IonisationBox.c:1524`）

```c
for (R_ct = n_radii; R_ct--; )   // 从最大 R 递减到最小 R
```

这是 21cmFAST 的核心——**Excursion Set 原理**（主手册 §8.2.1）：对每个滤波半径 $R$ 从大到小尝试。

对一个给定的 $R$（记 `rspec_array[R_index]`），做：

```
copy_filter_transform(fg, R_index)
  → 把"源格点场"（fourier_grid）拷贝到 k 空间
  → filter_box(R) 施加球 top-hat of radius R（k 空间乘法）
  → 逆 FFT → deltax_filtered 等实空间场

calculate_fcoll_grid(fg, rspec, ...)
  → 遍历所有格点，计算每个格点的光子预算（定位见 §3.0，内部见 §3）

find_ionised_regions(fg, box, rspec, ...)
  → 遍历所有格点，判断电离条件，标记 x_HII（详见 §4）
```

**关键**：`R_ct` 递减意味着**先试大球再试小球**——大球能收集更多光子的格点优先电离。被大球电离的格点在后续小球壳层被跳过。

每次 `copy_filter_transform` 对以下场施加 R 波滤（即平滑到尺度 R）：

| Fourier 场                           | 目的                                                 |
| ------------------------------------ | ---------------------------------------------------- |
| `fourier_grid[*].deltax`           | 平滑密度 →`deltax_filtered`                       |
| `fourier_grid[*].prev_deltax`      | 上步密度平滑（$M_{\rm crit}$ 差分修正用）          |
| `fourier_grid[*].log10_Mturn`      | 平滑$M_{\rm crit}$ → `log10_Mturnover_filtered` |
| `fourier_grid[*].log10_Mturn_MINI` | 同上 MINI 版                                         |
| `fourier_grid[*].stars`            | 平滑 Lagrangian SFR 场（混合源网格模式下使用）       |
| `fourier_grid[*].sfr`              | 平滑 SFR → 用于 INHOMO_RECO 复合修正                |
| `fourier_grid[*].N_rec`            | 平滑复合数（当 INHOMO_RECO 启用）                    |
| `fourier_grid[*].xe`               | 平滑电子丰度（USE_TS_FLUCT）                         |

**滤波的数学**：`copy_filter_transform` 内的 `filter_box`（`filtering.c:118`）先在 k 空间乘窗函数、再逆 FFT：

$$
\delta_R(\mathbf{x}) = \int \frac{d^3k}{(2\pi)^3}\,\tilde\delta(\mathbf{k})\,\tilde W(kR)\,e^{i\mathbf{k}\cdot\mathbf{x}}
$$

窗函数按 `HII_FILTER`（`filtering.c:31-45`）：

| 值            | 窗             | $\tilde W(kR)$                                            | 实空间含义                                                                                                                  |
| ------------- | -------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `0`（默认） | 实空间 top-hat | $\dfrac{3(\sin kR-kR\cos kR)}{(kR)^3}$                    | $\delta_R(\mathbf{x})=\frac{3}{4\pi R^3}\int_{|\mathbf{r}|<R}d^3r\,\delta(\mathbf{x}+\mathbf{r})$：球内**等权平均** |
| `1`         | sharp-k        | $\Theta(k_c-k)$ | 球内严格等权，$M\propto R^3$ 严格成立 |                                                                                                                             |
| `2`         | 高斯           | $e^{-0.413\,(kR)^2}$                                      | 方差匹配 top-hat 的软窗                                                                                                     |

**关键**：实空间 top-hat 窗满足 $\int d^3r\,W(\mathbf{r})=1$，因此滤波是**平均**（量纲不变）而非求和——这决定了 §3.3 里 $f_{\rm coll}(\delta_R)$ 的量纲是"份额/归一化光子强度"，也决定了 §3.2 里 Lagrangian 的 `stars_filtered` 是"球内平均源强度"而不是"总光子数"。

---

## 3. calculate_fcoll_grid 内部（光子预算）

### 3.0 定位：谁调用、何时调、输入输出

先回答"它在哪、为什么此刻出现"——这是全文最容易被跳过的函数：

```
调用位置（本文档 §2 阶段 B）：
  ComputeIonizedBox (IonisationBox.c:1492)
   └─ 阶段 B 壳层循环（R 从大到小，IonisationBox.c:1524）
       ├─ copy_filter_transform(R)   ← 先把 δ、M_crit、stars 等平滑到尺度 R
       ├─ calculate_fcoll_grid(R)    ← 本节主角（IonisationBox.c:790）
       │     输入： 平滑后的 δ_R、log10_Mturnover_R（M_crit 场）、
       │            stars_filtered/sfr_filtered（仅 Lagrangian 模式）
       │            + scaling constants（ζ、标度关系参数，主手册 §5）
       │     输出： Splined_Fcoll、Splined_Fcoll_MINI（光子预算，格点数组）
       │            主手册 §2 的 ζ·f_coll 里的 f_coll
       └─ find_ionised_regions(R)    ← 用 Splined_Fcoll 判断电离（§4）
```

**调用时机**：每个壳层半径 $R$ 调一次（最多 `n_radii` 次），不是全函数一次。**对应主手册**：Path A（条件积分）= §3 + §6；Lagrangian 直接取场 = §8。**物理问题**：$f_{\rm coll}(\delta_R)$ = "尺度 $R$ 内、密度为 $\delta_R$ 的区域内，质量落在 $[M_{\min}, M_{\max}]$（主手册 §4.4 积分区间）的晕的质量份额，按 §2 的标度关系折成光子产出"——即主手册核心公式的积分在格点上的实例化。

### 3.1 Eulerian 与 Lagrangian：同一个 $f_{\rm coll}$，两种"源"模型（物理总览）

先回答最根本的问题：**为什么同一件事（算光子预算）要分两条路？** 因为"一个密度为 $\delta_R$ 的区域能产生多少电离光子"这个量，本质上取决于如何描述**星系源**——是当作连续场，还是当作离散的晕目录。**注意：这两条路不是独立开关，而是 `SOURCE_MODEL` 的派生属性**（`IonisationBox.c:152-153`）——选 `0/1` 自动进入 Eulerian 族，选 `2/3/4` 自动进入 Lagrangian 族，**没有"单独切换 Eulerian/Lagrangian"的选项**，族随模式而定：

```c
consts->mass_dep_zeta        = matter_options_global->SOURCE_MODEL > 0;
consts->lagrangian_source_grids = matter_options_global->SOURCE_MODEL > 1;
```

| `SOURCE_MODEL`                          | 族         | $f_{\rm coll}$ 怎么来                                                                                                                    | 效率 ζ               | 物理假设                                                     |
| ----------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | ------------------------------------------------------------ |
| `0` `CONST-ION-EFF`                   | Eulerian   | `EvaluateFcoll_delta`：纯坍缩分数 $F_{>\sigma_{\min}}(\delta_R)$ | `HII_EFF_FACTOR` 常数 | 所有 >$M_{\min}$ 的晕一视同仁，固定效率 |                       |                                                              |
| `1` `E-INTEGRAL`                      | Eulerian   | 条件积分`EvaluateNion_Conditional`：条件质量函数 × 单晕产出                                                                             | 质量依赖`ζ(δ_R)`  | 源是密度场的**光滑函数**，晕性质严格等于标度关系期望值 |
| `2` `L-INTEGRAL`                      | Lagrangian | 直接取`stars_filtered` 混合源网格（主手册 §8）                                                                                          | `= 1`（已折进源场） | 源是**离散晕目录的采样**，保留 Poisson 噪声            |
| `3` `DEXM-ESF`                        | Lagrangian | 同上（HaloBox 端多离散晕采样到 cell 质量）                                                                                                 | `= 1`               | 同上                                                         |
| `4` `CHMF-SAMPLER` **（默认）** | Lagrangian | 同上（采样占比最大）                                                                                                                       | `= 1`               | 同上                                                         |

**物理直觉——两种模式的本质区别：**

- **Eulerian（欧拉，站在空间点看）**：把源当作确定性平均场。给定 $\delta_R$，星系形成是期望过程：条件质量函数 $dn_c/d\ln M(M|\delta_R)$ 给出"区域内质量为 $M$ 的晕**平均**有几个"，每个晕按标度关系产生**期望**光子数。优点：无需追踪单个晕，积分可以查表（`USE_INTERPOLATION_TABLES`），快；缺点：**抹掉了离散性**。EoR 早期源稀少，一个格点常常只有零星几个晕——实际光子产出是强 Poisson 涨落（一个碰巧装了大晕的格点，光子远超期望值），期望近似把这种涨落抹平，导致电离图样偏"扩散、模糊"，且低估光子匮乏区的偶然电离。
- **Lagrangian（拉格朗日，跟着物质走）**：在 `ComputeHaloBox` 阶段（步骤 5a）就从晕目录**真正采样**出每个格点的源：低质量端（晕多、Poisson 噪声相对小）用积分期望值，大质量端（晕少、个体差异主导）用 Poisson 抽样（混合源网格，主手册 §8）。壳层循环里不再积分，直接读这个场。优点：保留源的离散性和晕际不均匀性，电离图样更真实（更"泡状"）；代价：必须先算完整晕盒（重），且每格点光子数是抽样结果、带噪声。

**为什么代码这么分**：这是**精度 vs 速度**的权衡。欧拉族（0/1）的定位是快速半解析模拟——`E-INTEGRAL` 一档在查表后每个格点只用 O(1) 次运算算 $f_{\rm coll}$；拉格朗日族（2/3/4）是"物理更真实"模式，与 `INHOMO_RECO` 搭配还能直接用 SFR 场算局域复合（行 1082-1093）。**注意默认值是 `CHMF-SAMPLER`（拉格朗日族）**（`inputs.py:682-684`），不是 Eulerian——v4 默认就带离散晕目录，用于保留早期稀有源的电离涨落。经典 `SOURCE_MODEL=0` 则保留 21cmFAST 原始版本的行为（常数效率、无质量依赖），用于与旧结果对比。

**一个常被问错的点**：Lagrangian 模式下判据里 `ion_eff_factor = 1`（`IonisationBox.c:173-175`），**不是**说"电离效率是 1"，而是 $f_\star$、$f_{\rm esc}$、$N_\gamma$ 已经在 `ComputeHaloBox` 阶段折进 `stars_filtered` 源场了，判据处不需要再乘。Eulerian 模式下源场是"裸密度"，效率必须在判据处由 `ζ(δ_R)$ 补上。

下面分别展开两条路径的实现细节。**顺序说明**：实现小节按代码行号排（Lagrangian 分支在 `calculate_fcoll_grid` 里先出现，行 817；Eulerian 在行 834），与 §3.1 总览表"先欧后拉"的罗列顺序无关。

### 3.2 Lagrangian 模式（`SOURCE_MODEL` 2/3/4，行 817-833）

直接从混合源网格取：`Splined_Fcoll = stars_filtered[cell]`（行 826）。

ComputeHaloBox **已经为每个格点完成了混合源网格**（主手册 §8）：低质量端由 `set_fixed_grids` 积分期望值、大质量端由 `sum_halos_onto_grid` 做 Poisson 采样（`HaloBox.c:628-644`），二者合并进 `stars_filtered`。壳层循环内**不再做 Path A 条件积分**，直接取该场（`Splined_Fcoll_MINI = 0`，mini 已含在源场里，行 828）。

**是"球内等权平均"，不是"求和"**（`IonisationBox.c:613-615`，`filter_hf = USE_EXP_FILTER ? 3 : hii_filter`）：

$$
\overline{n}_{\rm ion}(\mathbf{x};R) = \frac{3}{4\pi R^3}\int_{|\mathbf{r}|<R} d^3r\, n_{\rm ion}(\mathbf{x}+\mathbf{r})
$$

卷积窗是归一化的（$\int W\,d^3r=1$），量纲保持为"每格光子强度"的平均——因为 `n_ion` 已含 $f_\star$、$f_{\rm esc}$、$N_\gamma$ 全部效率，平均后直接当 `Splined_Fcoll` 用（`ion_eff_factor=1`）。若开 `USE_EXP_FILTER`，窗换成 Davies & Furlanetto 的指数 MFP 窗 `exp_mfp_filter`（`filtering.c:79-103`），实空间约 $e^{-r/\lambda}$ 加权、远源按 $e^{-R/\lambda}$ 衰减——对应"光子传播 R 距离逃出 IGM"的概率，不再是等权相加。

**$M_{\rm crit}$ 跳变修正**（行 830-831）——这是 Lagrangian 特有的一步，物理上很重要：

```
Nion_smoothed(z, M_crit) = Nion(z, M_crit)
    + [Nion(z_prev, M_crit_prev) - Nion(z_prev, M_crit)]
```

**为什么需要**：混合源网格的离散采样是用**上一步**的 $M_{\rm crit}$ 做截断生成的（晕表在步骤 5a 已定）。但本步的 $M_{\rm crit}$ 可能因 LW 反馈（§6 闭环）发生变化——若 $M_{\rm crit}$ 跳变，直接乘一个用新 $M_{\rm crit}$ 算的因子会让 $f_{\rm coll}$ 不连续。修正项的物理含义：把 $M_{\rm crit}$ 变化对光子预算的贡献拆出来，用**积分量**（对密度条件积分，差异小、较精确）补齐采样与期望之间的差。等价于"假设 $f_{\rm coll}$ 对 $M_{\rm crit}$ 的依赖是光滑的，把跳变部分线性化"。

### 3.3 Eulerian 模式（`SOURCE_MODEL` 0/1，行 834-877）

每个格点用条件积分（Path A），积分式（主手册 §6、`EvaluateNion_Conditional`）：

$$
f_{\rm coll}(\delta_R) = \int_{\ln M_{\min}}^{\ln M_{\max}} d\ln M\ \frac{dn_c}{d\ln M}(M\,|\,\delta_R)\ \bar{n}_{\rm ion}(M)
$$

其中 $dn_c/d\ln M(M|\delta_R)$ 是**条件质量函数**——excursion set 的核心工具，回答"给定尺度 $R$ 内平均过密度 $\delta_R$，质量为 $M$ 的晕的数量期望"。物理上它编码了**偏袒（bias）**：高密度区有更多、更大的晕，故 $f_{\rm coll}$ 是 $\delta_R$ 的增函数。$M_{\min}$ 由平滑后的 $M_{\rm crit}$ 场决定（LW 反馈，§6），$M_{\max}$ 由滤波半径决定（$M_{\max,R}={\rm RtoM}(R)$，比 $R$ 更大的晕不算"在 $R$ 内"）。

实现细节（行 834-877）：

1. **质量依赖积分路径**（`mass_dep_zeta=True`，即 `SOURCE_MODEL==1`）：主积分 `EvaluateNion_Conditional(δ, M_turn, ...)` 得 ACG 产出；**若再开 `USE_MINI_HALOS`**，才先 `EvaluateNion_Conditional_MINI(δ, M_turn_MINI, ...)` 得 MCG 产出（两个独立积分，同区间+指数窗分离，见主手册 §6 双函数讨论）。两者都走 `Nion_ConditionalM*`，内部用 `INTEGRATION_METHOD_ATOMIC/MINI` 指定的积分器；`USE_INTERPOLATION_TABLES>1` 时直接查 $\ln f_{\rm coll}(\delta, \log_{10}M_{\rm turn})$ 二维表（`interp_tables.c:994-1022`）——这是 Eulerian 能快的关键：条件积分只在建表时做一次，壳层循环里全部 O(1) 查表。
2. **$M_{\rm crit}$ 变化修正**（行 848-866）：当前步与上步 $M_{\rm crit}$ 不同时，额外评估 `prev_Splined_Fcoll = EvaluateNion_Conditional(prev_δ, prev_M_turn, prev_gf)`。**物理含义与 §3.2 相同**——$f_{\rm coll}$ 对 $M_{\min}$（即 $M_{\rm crit}$）敏感（软截断尾部，见主手册 §7.1），$M_{\rm crit}$ 跳变会让 $\langle N_{\rm ion}\rangle$ 跳变；用上步密度、上步 $M_{\rm crit}$ 的积分做差分，保证连续。注意这里的触发条件是**上一红移步**的全局量 `prev mean_f_coll_MINI·ion_eff_factor_mini_gl + prev mean_f_coll·ion_eff_factor_gl > 1e-4`（行 848-852）：上一步电离率极低时跳过整个修正（prev=0）。由于条件是全局标量，对盒子内所有格点同真同假，是"整盒跳过"而非逐格判断——纯性能优化（避免几乎无电离时昂贵的 prev 积分）。
3. **无 MCG**（`mass_dep_zeta=False`，即 `SOURCE_MODEL==0`）：仅 `EvaluateFcoll_delta(δ, gf, σ_min, σ_max)`，即 $F_{>\sigma_{\min}}$ 坍缩分数（`FgtrM_bias_fast`）。没有质量积分、没有质量依赖——这就是经典 21cmFAST 的 $\zeta f_{\rm coll}$ 常数效率模型。

#### 完整公式链（Eulerian：密度 → 平滑 → 条件积分 → ζ）

整个链路（§2.2 滤波数学 + 本节积分）：

$$
\delta(\mathbf{x}) \xrightarrow[\text{top-hat 平滑}]{} \delta_R(\mathbf{x})
\xrightarrow[\text{条件 HMF 积分}]{} f_{\rm coll}(\delta_R)
\xrightarrow{\times\,\zeta} \text{判据}
$$

**条件质量函数显式式**（EPS 形式，`hmf.c:285-298`；$\sigma_1\equiv\sigma(M)$、$\sigma_R\equiv\sigma(M_{\max}(R))$；ST/Delos 为移动势垒的推广）：

$$
\frac{dn_{\rm cond}}{d\ln M}(M\,|\,\delta_R) =
-\frac{(\delta_c-\delta_R)\,\frac{d\sigma^2}{d\ln M}}
{\sqrt{2\pi}\,(\sigma^2-\sigma_R^2)^{3/2}}
\exp\!\left[-\frac{(\delta_c-\delta_R)^2}{2(\sigma^2-\sigma_R^2)}\right]
$$

**单晕产出是"归一化"的**：被积函数里的 $\tilde f_* = (M/10^{10}M_\odot)^{\alpha_*}$、$\tilde f_{\rm esc}$ 同理，且 `log_scaling_PL_limit` 非 clamp 分支**不含 $\ln_{\rm norm}$**（`scaling_relations.c:210-216`）——真正的 $f_{*,10}f_{\rm esc,10}$ 被拆到外部的 ζ，所以"归一化积分 × ζ"的分解成立：

$$
f_{\rm coll}(\delta_R) =
\int_{\ln M_{\min}}^{\ln M_{\max}(R)} d\ln M\;
\frac{dn_{\rm cond}}{d\ln M}(M|\delta_R)\;
\tilde f_*(M)\,\tilde f_{\rm esc}(M)\,M\,e^{-M_{\rm turn}/M}
$$

积分区间：下限 $M_{\min}$ = 平滑后的 $M_{\rm crit}$ 场（LW 反馈，§6），被积函数内另有指数软截断 $e^{-M_{\rm turn}/M}$；上限 $M_{\max}(R)=\frac{4\pi}{3}\bar\rho_m R^3 = {\rm RtoM}(R)$——半径 $R$ 球内的**总质量**，比它更大的晕不算"在 $R$ 内"。对应的方差 $\sigma_R$ 经 `rspec->sigma_maxmass` 传入。

**ζ 的拆分**：`Nion_ConditionalM` 返回归一化量，效率基准 $\zeta = f_{*,10}f_{\rm esc,10}\zeta_{\rm ion}$ 留在 `ion_eff_factor`（`IonisationBox.c:164,177`），判据处：

$$
\zeta\, f_{\rm coll}(\delta_R) + \zeta_{\rm mini}\, f_{\rm coll,mini}(\delta_R)
\;>\; (1+\bar n_{\rm rec})\,(1-x_e^X)
$$

与 §3.2 的对应：Eulerian 的"对 $\delta_R$ 的条件积分"正是 Lagrangian "对 $n_{\rm ion}$ 的平滑"的解析期望版本——密度高斯、采样充分时两者等价；区别在 Eulerian 把「密度→源」当确定性函数（抹掉晕的 Poisson 涨落），Lagrangian 保留真实晕位置与离散性。

---

## 4. find_ionised_regions 内部（电离判断）

`find_ionised_regions`（`IonisationBox.c:1060`）是三重循环（`for(x) for(y) for(z)`）遍历所有格点。

### 4.1 电离条件（行 1112-1114）

这是 §2.0 三条通道汇合的落点。判据的物理形式是 excursion-set 的光子预算不等式：**滤波尺度 $R$ 内电离光子数 ≥ 消耗数（复合 + 残余中性氢）**

$$
\langle n_{\rm ion}\rangle_R \;\ge\; \langle n_{\rm rec}\rangle_R
$$

代码逐格点实现为：

```c
if (curr_fcoll * ion_eff + curr_fcoll_mini * ion_eff_mini
    > (1 + rec) * (1 - xHII_from_xrays))
    // 电离！
```

$$
\zeta\, f_{\rm coll}(\delta_R) \;+\; \zeta_{\rm mini}\, f_{\rm coll,mini}(\delta_R)
\;>\;
(1+\bar{n}_{\rm rec})\,(1-x_e^{\rm X})
$$

**判据两侧的量纲必须一致：都是"每单位重子质量的光子数"（无量纲）**——这是整个不等式成立的前提，也是最容易误读的地方。三个概念先厘清：

- **"每重子"还是"每重子质量"？** 代码里除的是**重子质量密度** $\rho_{\rm crit}\Omega_b(1+\delta)$（行 1064-1065），严格说是"每单位重子质量的光子数"。但质量密度与重子**数**密度只差常数 $m_p$，所以两种说法是同一件事——文献口语说"每重子"，代码实际按质量密度除。关键是两侧都归一到"单位重子"基准。
- **不是"每秒"**：判据两侧都是**累积光子数**——$N_\gamma$ 是恒星寿命内的光子总数，$\bar n_{\rm rec}$ 是到当前时刻的累积复合数（见下），均无量纲。
- **Nγ 的"重子"≠ 判据的"重子"**：Nγ（默认 5000，`inputs.py:1259-1260`）是"**恒星内**的重子"——每个参与恒星形成的重子产出的电离光子数；判据右侧的"重子"是**当地所有重子**（含未坍缩进晕的）。两个基准靠效率链换算（见下文公式）。

**为什么 Lagrangian 端必须除**——因为它的 `n_ion` 是**绝对光子数密度**，不是份额：

```c
// HaloBox.c:88-89 —— 单晕的光子数（无体积因子）
n_ion_sample = stellar_mass * pop2_ion * fesc + stellar_mass_mini * pop3_ion * fesc_mini;
// map_mass.c:458-459 —— 网格化后乘格点体积倒数
boxes->n_ion[i_cell] *= cell_vol_inv;   // → 光子数/Mpc³（密度！）
```

它带着"当地有多少重子"的密度信息，**不能直接拿去比较**。判据前先除以当地重子质量密度（行 1064-1065）把密度剥离：

$$
\frac{n_{\rm ion}(\mathbf{x};R)}{\rho_{\rm crit}\Omega_b\,(1+\delta_R(\mathbf{x}))}
\;\longrightarrow\;\text{每重子光子数}
$$

**Eulerian 端不用除**——因为它的条件质量函数**根本不是"数密度"，而是"份额导数"**。通常的 HMF 返回每 Mpc³ 每 M 的光晕**数密度**：

$$
\frac{dn_c}{dM} = \frac{\bar\rho_m}{M}\,\frac{df_c}{dM}
$$

要从中得到坍缩质量**份额** $f_{\rm coll}$，标准算法必须乘 $M$ 再除以 $\bar\rho_m$——这个 $M/\bar\rho_m$ 就是"隐式除法"：

$$
f_{\rm coll} = \int \frac{M}{\bar\rho_m}\,\frac{dn_c}{dM}\,dM = \int \frac{df_c}{dM}\,dM
$$

而代码的 `dNdM_conditional_EPS`（`hmf.c:285-298`，条件 EPS / Lacey & Cole 1993）返回的**就是**右边那个 $df_c/dM$——EPS 公式的质量份额形式，$\bar\rho_m$ 与 $M$ 因子从头到尾没出现过：

$$
\frac{df_c}{dM}\bigg|_{\delta_R} = -\frac{\delta_c - \delta_R}{\sqrt{2\pi}}\,
\frac{d\sigma^2/dM}{(\sigma^2 - \sigma_R^2)^{3/2}}\,
\exp\!\left[-\frac{(\delta_c - \delta_R)^2}{2(\sigma^2 - \sigma_R^2)}\right]
$$

（$\delta_c$ 与条件阈值 $\delta_R$ 均经增长因子线性外推，对应代码 `del = (delta_c_sph - delta_cond)/growthf`；$d\sigma^2/dM<0$，负号与导数共同保证 $df_c/dM>0$。）

于是条件坍缩份额直接就是一次**无量纲**积分（`hmf.c:473-475`：积分变量是 $\ln M$，被积函数取 $M\cdot df_c/dM = df_c/d\ln M$）：

$$
f_{\rm coll}(\delta_R) = \int_{\ln M_{\min}(\delta_R)}^{\infty} \frac{df_c}{d\ln M}\,d\ln M
= \int_{M_{\min}(\delta_R)}^{\infty} \frac{df_c}{dM}\,dM
\quad(\text{无量纲份额})
$$

**这就是"隐式除法"的全部含义**：$df_c$ 的定义是"质量份额"而非"光晕数"，除以 $\bar\rho_m/M$ 的动作在 EPS 公式的定义里就完成了——密度信息从未进入积分。`conditional_hmf` 的注释印证了这一点（`hmf.c:439`：`dNdlnM = dfcoll/dM * M / M * constants`，"$M/M$"即换到 $\ln M$ 时质量因子自行抵消）。而 Lagrangian 端 `n_ion` 是绝对密度，享受不到这层"定义内归一化"，必须显式除。代码注释说得最直白（`IonisationBox.c:1060-1063`）：

```C
// Since the halo boxes give ionising photon output, this term accounts for the
// local density of absorbers
//   We have separated the source/absorber filtering in the halo model so this
//   is necessary
```

**"ζ f_coll 就是 n_ion"要修正为**：ζ f_coll 不是 `n_ion` 本身，而是 `n_ion` **除以重子质量密度之后**：

$$
\frac{n_{\rm ion}(\text{光子数/Mpc}^3)}{\rho_b(\text{M}_\odot/\text{Mpc}^3)}
\;\Longleftrightarrow\;
\zeta f_{\rm coll}
$$

Eulerian 端的除法是**隐式**的（藏在 $f_{\rm coll}$ 份额定义里），Lagrangian 端是**显式**的（因为 $n_{\rm ion}$ 是绝对密度）。两条路径殊途同归，都是"每重子光子数"。

**Nγ 与 $f_{\rm coll}$ 的基准换算**（效率参数拆法见 §3.3）：Nγ 提供"光子/恒星重子"，$f_{\star10}$ 与 $f_{\rm coll}$ 依次把它换成"光子/总重子"：

$$
\zeta f_{\rm coll} = \underbrace{f_{\star10}}_{\frac{\text{恒星重子}}{\text{晕重子}}}
\underbrace{f_{\rm esc10}}_{\text{逃逸}}
\underbrace{N_\gamma}_{\frac{\text{光子}}{\text{恒星重子}}}
\times \underbrace{f_{\rm coll}}_{\frac{\text{晕重子}}{\text{总重子}}}
= \frac{\text{光子}}{\text{总重子}}
$$

右侧的 `rec` 同样做了每重子归一化（行 1090 `rec /= (1+curr_dens)`）——`recombinations.c:179` 注释即为 "recombination rate **per baryon**"。

于是判据的物理语言可以压缩为：

$$
\underbrace{\text{每重子电离光子供给（累积）}}_{\zeta f_{\rm coll}(\delta_R)+\zeta_{\rm mini}f_{\rm coll,mini}(\delta_R)}
\;>\;
\underbrace{\text{每重子光子消耗（累积）}}_{(1-x_e^{\rm X})\,(1+\bar n_{\rm rec})}
$$

两条通路数值一致的机制：共享同一标度关系与同一效率参数，且 Lagrangian 端靠 `mean_fix_term_acg`（行 1020-1021，§2.0 通道 C）把采样盒平均**强制校准**到解析期望 `mean_f_coll`——"对齐"靠校准保证，不是天然相等（Poisson 涨落见 §3.1）。

各量定义（与 §2.0 通道一一对应）：

| 符号                                                                                                                                                    | 代码                | 定义与来源                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| $\zeta$ | `ion_eff` | **电离效率（通道 A 的归一）**：$\zeta = f_{\star,10}\, f_{\rm esc,10}\, N_{\gamma,\rm II}$（`IonisationBox.c:164`） |                     |                                                                                                                                              |
| $\zeta_{\rm mini}$ | `ion_eff_mini` | MCG 版：$\zeta_{\rm mini} = f_{\star,7}\, f_{\rm esc,7}\, N_{\gamma,\rm III}$（`IonisationBox.c:165`）    |                     |                                                                                                                                              |
| $f_{\rm coll}(\delta_R)$                                                                                                                              | `curr_fcoll`      | **光子预算（通道 A）**：尺度 $R$ 内落在 ACG 质量区间的晕质量份额，经条件积分或混合源网格得到（§3）；$f_{\rm coll,mini}$ 为 MCG 版 |
| $\bar{n}_{\rm rec}$                                                                                                                                   | `rec`             | **复合因子（通道 C）**：均匀复合常数，`INHOMO_RECO` 时叠加 `N_rec_filtered` 场                                                     |
| $x_e^{\rm X}$                                                                                                                                         | `xHII_from_xrays` | **X 射线预电离份额（通道 B）**：上一步 `spin_temp->xray_ionised_fraction` 经壳层滤波（`IonisationBox.c:1098, 1504-1506`）          |

**X 射线在判据里的唯一显式角色就是右边的 $(1-x_e^{\rm X})$**：把中性份额从 1 降到 $1-x_e^{\rm X}$，等效降低电离门槛。Eulerian 模式下 $f_{\rm coll}$ 本身的积分还隐含第二个 X 射线关联——$M_{\rm crit}$ 场（LW 反馈，§6）决定了积分下限 $M_{\min}$，而 $M_{\rm crit}$ 由 X 射线/恒星场共同驱动。

（$f_{\rm coll}$ 的完整积分式不在此重复：Eulerian 见 §3.3"完整公式链"，Lagrangian 见 §3.2。）

**判据右边的物理拆解——每个因子回答"这笔光子账为什么这么贵"**：

| 因子                                                                                                                                                                                                      | 物理含义                                                                                                                                            | 代码来源 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| $(1-x_e^{\rm X})$ | **实际待电离的中性份额**。$x_e^{\rm X}$ 是 X 射线预电离留下的残余电子（通道 B，行 1098）：已经电离的重子不必再花光子，所以中性份额从 1 降到 $1-x_e^{\rm X}$，等效降低门槛 | `xHII_from_xrays`                                                                                                                                 |          |
| $1$                                                                                                                                                                                                     | **电离一个氢原子本身的成本**：每个中性重子至少需要 1 个 $h\nu>13.6\,$eV 光子                                                                | 常数 1   |
| $\bar n_{\rm rec}$                                                                                                                                                                                      | **维持成本**：已电离的重子到当前时刻累计平均复合 $\bar n_{\rm rec}$ 次，每次复合都要再电离补 1 个光子。复合不是一次性消费，而是持续的"漏水" | `rec`  |

$\bar n_{\rm rec}$ 的物理来源（`IonisationBox.c:1277-1278`，通道 C）：每格点每时间步的复合增量

$$
dN_{\rm rec} = R_{\rm rec}(z_{\rm eff},\Gamma)\,\frac{dt}{dz}\,dz\,(1-x_{\rm H})
$$

复合率 $R_{\rm rec}$ 依赖有效红移与当地电离背景 $\Gamma$（光致电离屏蔽，`splined_recombination_rate`），只作用在已电离部分 $(1-x_{\rm H})$，逐时间步累加进 `cumulative_recombinations`；判据处再除以 $(1+\delta)$ 归一到每重子。**注意 $\bar n_{\rm rec}$ 是"累积"的每重子复合数**（不是瞬时速率），这正是 `INHOMO_RECO` 时它需要随壳层滤波（行 1087）的原因——复合数也要按 R 球平均，才能与 R 球内的光子供给同尺度比较。

**Excursion-set 扫描的物理图像**（行 1524 起）：对每个格点，从最大半径 $R$ 递减尝试。第一个满足上式的 $R$ 定义了该格点 HII 泡的**尺度**——光子从 $R$ 球内全部源收集，球边界正是"供给=消耗"的临界处。$R$ 递减 = 泡向内收缩的尝试：大球光子不够（被稀薄源区拖累）就换小球；**中心格点被"最大可行 $R$"电离，这就是电离图样中泡尺寸的由来**。已被更大 $R$ 标记电离的格点，在后续更小 $R$ 壳层被跳过（Center/Sphere 模式见 §4.2）。

### 4.2 两种标记模式（行 1144-1152）

| 模式                                     | 机制                                 |
| ---------------------------------------- | ------------------------------------ |
| Center（`IONISE_ENTIRE_SPHERE=false`） | R 球光子充分 → 只标中心格点为电离   |
| Sphere（`IONISE_ENTIRE_SPHERE=true`）  | R 球光子充分 → 球内所有格点标记电离 |

### 4.3 部分电离（行 1155-1190）

在最后一个壳层（`R_index==0`）且格点尚未被完全电离时，执行部分电离：

```c
res_xH = 1.0 - curr_fcoll * ion_eff - curr_fcoll_mini * ion_eff_mini
res_xH -= xHII_from_xrays
// clamp 到 [0, 1]
box->neutral_fraction[cell] = res_xH
```

若 `USE_TS_FLUCT=True`，还同时根据 `x_HII` 计算部分电离温度 $T_K$（`ComputePartiallyIonizedTemperature`）。

**部分电离的物理**：格点在**所有** $R$ 上都不满足判据（供给恒小于消耗），说明光子不足——但它也不是完全中性。剩余中性分数就是"欠账"：

$$
x_{\rm H} = 1 - \underbrace{\big[\zeta f_{\rm coll}+\zeta_{\rm mini}f_{\rm coll,mini}\big]}_{\text{已电离的每重子光子}} - \underbrace{x_e^{\rm X}}_{\text{X 射线已电离份额}}
$$

物理含义：供给的光子把对应份额的重子电离了，剩下的 $\big[1-\zeta f_{\rm coll}-\zeta_{\rm mini}f_{\rm coll,mini}\big]$ 没有被电离（再扣除 X 射线预电离份额，clamp 到 $[0,1]$）。这是"光子星斥（photon-starved）"区——再电离进行中尚未被泡覆盖的区域，$x_{\rm H}$ 在 0 到 1 之间连续取值，为温度场（`ComputePartiallyIonizedTemperature`）提供边界条件。**与完全电离格点的差异**：完全电离（§4.1）表示供给溢出，$x_{\rm H}=0$；部分电离表示供给连最小 $R$ 球都覆盖不了，$x_{\rm H}>0$。

### 4.4 判据与"再电离反馈"：两个"再电离"的区分

判据本身描述的是**再电离过程**——这个格点此刻是否被电离（局部事件）。而冷却链路里的"再电离反馈"（`thermochem.c:302-307`，Sobacchi & Mesinger 2013 参数化）是**同一个过程的后果反过来抑制恒星形成**，两者不是一回事：

|          | 判据（本节）               | 再电离反馈（`thermochem.c`）                                                                                                                                    |
| -------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本质     | 过程：IGM 被电离的局部判据 | 反馈：UVB 抬高$M_{\rm crit}$，抑制小晕恒星形成                                                                                                                  |
| 作用对象 | 格点（宏观 IGM）           | 单个晕（微观）                                                                                                                                                    |
| 物理量   | $x_{\rm HII}$ 场推进     | $M_{\rm crit}^{\rm RE} = 3\times10^9\,(2\Gamma_{\rm HII})^{0.17}\left(\frac{1+z}{10}\right)^{-2.1}\left[1-\left(\frac{1+z}{1+z_{\rm IN}}\right)^2\right]^{2.5}$ |
| 机制     | 光子供给 vs 复合消耗       | UVB 光致蒸发加热 vs 气体冷却                                                                                                                                      |

**反馈进入判据的路径**：再电离进行 → 出现电离背景 UVB（$\Gamma_{\rm HII}$ 增大）→ $M_{\rm crit}^{\rm RE}$ 上升 → 积分下限 $M_{\min}$ 抬高（`hmf.c:719-720` 的 `lnM_lo_limit`）→ $f_{\rm coll}$ 变小（§3.3 积分核尾部被截）→ 判据左侧供给减少 → 再电离放缓。这是自洽**负反馈闭环**：

$$
\text{再电离} \;\to\; \Gamma_{\rm HII}\uparrow \;\to\; M_{\rm crit}\uparrow \;\to\; f_{\rm coll}\downarrow \;\to\; \text{电离源减少} \;\to\; \text{再电离放缓}
$$

时间上反馈只在再电离已开始后开启（$z<z_{\rm IN}$ 且 $\Gamma_{\rm HII}>0$ 时非零）。**一句话**：判据回答"IGM 该不该电离"（需求/供给平衡），反馈回答"电离光子从哪来"（源的门槛），二者经 $\Gamma_{\rm HII}$ 与 $f_{\rm coll}$ 互相咬合、构成闭环。

---

## 5. 阶段 E：后处理

壳层循环结束后，`ComputeIonizedBox` 做收尾：

1. **全局统计量**：`mean_f_coll`、`mean_f_coll_MINI` 存入 `IonizedBox`，供下一步的 `prev_*` 使用
2. **温度赋值**：对已电离格点，调用 `set_ionized_temperatures` 设定 $T_K = T_{\rm re}$（再电离温度）
3. **LW 反馈场准备**：根据本步 SFRD 分布，计算 $J_{21}^{\rm LW}$ 场 → 输入下一步的 `lyman_werner_threshold` → 决定下一步的 $M_{\rm crit}$ 分布

---

## 6. LW 反馈闭环（跨步数据流）

这也是主手册 §4.3 的 $M_{\rm crit}$ 模型在代码中的落点：

```
t_n 步:
  calculate_fcoll_grid → Splined_Fcoll_MINI
  → 包含 MCG 的 SFRD 贡献
  → (在 ComputeIonizedBox 末尾)
  → 从 SFRD 场计算 J_LW 辐射场

t_{n+1} 步:
  (ComputeIonizedBox 开头,行 426-431)
  lyman_werner_threshold(z, J_LW, vcb)  ← 逐格 J_21_LW 场 + vcb
  → M_crit[cell] = F(J_LW, vcb, z)  [主手册 §4.3 公式]
  → M_crit 增大 → MCG 被抑制 → SFRD_MCG 降低
```

这是**负反馈自洽环**：MCG 越多 → LW 辐射越强 → $M_{\rm crit}$ 越高 → MCG 被更早抑制。通常 3-5 步收敛，代码默认在每个红移步间不迭代（单步假设 LW 场变化缓慢）。

---

## 7. 两种模式对比

| 维度                                                                                                            |      Eulerian（`SOURCE_MODEL` 0/1）      |          Lagrangian（`SOURCE_MODEL` 2/3/4）          |
| --------------------------------------------------------------------------------------------------------------- | :----------------------------------------: | :-----------------------------------------------------: |
| 光子预算来源                                                                                                    | 每个壳层现场积分$f_{\rm coll}(\delta_R)$ | HaloBox 混合源网格（低质量积分 + 大质量采样）+ FFT 平滑 |
| 额外开销                                                                                                        | `calculate_fcoll_grid` 每壳层逐格点积分 |           `ComputeHaloBox` 一次 + FFT 平滑           |
| Poisson 噪声                                                                                                    |         **无**（均为期望值）         |           **有**（离散采样的涨落保留）           |
| $M_{\rm crit}$ 修正 |       积分内换$M_{\rm turn}$ 参数       |            上步-本步$M_{\rm turn}$ 差分项 |                                            |                                                        |
| 大质量晕的稀有事件                                                                                              |           期望值平均化，可能低估           |              自然处理（Poisson + 双幂律）              |
| 适用场景                                                                                                        |          平滑大尺度、快速参数扫描          |           小体积盒子、精细统计、MCG 占主导时           |


---

# 附编 · 边界策略：$M_{\min}$ / $M_{\max}$ / $M_{\rm turn}$ 在 UMF 与 CMF 中的差异

前面把 ACG/MCG 的积分讲成一条链：**条件积分**算出每格的 $\varepsilon$，**均值校正**再用无条件平均把它拉回期望。这两步看起来是"同一个积分的两种算法"，实际不是——**三处边界策略并不相同**，最后的 `/` 比值就是在吸收这些差额。

> 一句话：$M_{\min}$ 同源同值；$M_{\max}$ 在 CMF 里被 $M_{\rm cell}$ 暗中截断；$M_{\rm turn}$ 一个逐格、一个全盒平均。

## 附1. 三条边界各自的角色

| 边界 | 性质 | 进入方式 | 物理含义 |
| --- | --- | --- | --- |
| $M_{\min}$ | 硬下界 | 积分下限 $\ln M_{\min}$ | 低于此质量的小晕不产星（维里温度 / 手动指定 / mini-halo 地板） |
| $M_{\max}$ | 硬上界 | 积分上限 | 高质量端 HMF 指数下降，写死已足够 |
| $M_{\rm turn}$ | **软**截断 | 被积函数里的指数项 $e^{-M/M_{\rm turn}}$ | 反馈抑制恒星形成的特征质量（§4.4.3） |

关键区别：前两个是**区间端点**，第三个是**被积函数的形状**。因此"区间相同"不等于"积分相同"。

## 附2. UMF（无条件）用的是什么

```c
/* EmissivityFields.c:91-96 */
int get_uhmf_averages(double M_min, double M_max, double M_turn_acg, double M_turn_mcg,
                      ScalingConstants *consts, IntegralProperties *averages_out) {
    double lnMmax = log(M_max);
    double lnMmin = log(M_min);
```

- **区间**：`[M_min, M_max]`，直接来自调用方，没有任何截断；
- **$M_{\rm turn}$**：用**全盒平均**的值：

```c
/* EmissivityFields.c:248-251 */
double M_turn_acg_global = pow(10, emissivity_fields->log10_mturn_acg_ave);
get_uhmf_averages(M_min, M_max, M_turn_acg_global, M_turn_mcg_global, consts, &averages_global);
```

`log10_mturn_acg_ave` 是 `get_log10_turnovers` (`EmissivityFields.c:592-659`) 算出的**盒平均**翻转质量。

## 附3. CMF（条件）用的是什么

```c
/* EmissivityFields.c:304-306 */
properties->n_ion = evaluate_nion_conditional_acg(dens, l10_mturn_acg, growth_z, M_min, M_max,
                                                  M_cell, sigma_cell, consts, false);
```

- **区间**：名义上同样是 `[M_min, M_max]`；
- **$M_{\rm turn}$**：用**逐格**的 $\log_{10}M_{\rm turn,acg}[i]$：

```c
/* map_mass.c:311-313 */
l10_mturn_mcg = log10_mturn_mcg_grid[dens_index];   // 电离反馈抬高阈值
```

**但那个 $M_{\max}$ 并不是真正生效的上限。**

## 附4. $M_{\max}$ 在 CMF 里被 $M_{\rm cell}$ 截断

条件质量函数的被积函数有一道硬门：

```c
/* hmf.c:323-325 */
// limit setting
if (sigma1 < sigma_cond) return 0.;
```

`sigma1 = σ(M)`、`sigma_cond = σ(M_cell)`。σ 随 M 单调下降，因此 **只要 $M > M_{\rm cell}$，被积函数直接返回 0**。

$$
\text{CMF 的有效区间} = \Big[\,M_{\min},\ \min(M_{\max},\ M_{\rm cell})\,\Big]
$$

而 UMF 一路积到 $M_{\max}$。两者相差的正是 $(M_{\rm cell}, M_{\max}]$ 这一段：

| 情形 | UMF | CMF | 是否可比 |
| --- | --- | --- | --- |
| $M_{\max} \le M_{\rm cell}$ | $[M_{\min},M_{\max}]$ | $[M_{\min},M_{\max}]$ | ✓ 一致 |
| $M_{\max} > M_{\rm cell}$（默认） | $[M_{\min},M_{\max}]$ | $[M_{\min},M_{\rm cell}]$ | ✗ 差一段 |

另有下界侧的对偶门：`if (lnM1 >= lnM_cond) return 0.`（`hmf.c:1171`）——若 $M_{\min} \ge M_{\rm cell}$，整格的条件积分为 0，而 UMF 仍有值。这属于参数配置病态（格子比最小源还小），不是数值误差。

## 附5. $M_{\max}$ 的三个分支

$M_{\max}$ 不是常数，按 `SOURCE_MODEL` 分三支（`EmissivityFields.c:786-794`）：

| 分支 | $M_{\max}$ | 代码 | 含义 |
| --- | --- | --- | --- |
| `CHMF_SAMPLER` | `SAMPLER_MIN_MASS` | `:787` | 大于此质量的晕由离散采样负责，不再解析积分 |
| `DEXM_ESF` | `RtoM(ℓ·BOX_LEN/DIM)` | `:789` | 与一个格子同体积的质量 |
| 其余 | $10^{16}\,M_\odot$（`M_MAX_INTEGRAL`，`hmf.h:11`） | `:793` | 高质量端 HMF 已指数下降，写死即可 |

注意 `DEXM_ESF` 分支的 $M_{\max}$ **恰好≈ $M_{\rm cell}$**，此时第 4 节那段差额消失；而 `CHMF_SAMPLER` 分支的 $M_{\max}$ 通常小于 $M_{\rm cell}$，差额同样消失。**差额主要在"其余"这一支（默认 $10^{16}$）最大。**

## 附6. 三处差额如何合起来

$$ \underbrace{\langle \varepsilon_{\rm CMF}\rangle}_{\text{场平均}} \;\ne\; \underbrace{\varepsilon_{\rm UMF}}_{\text{解析平均}} $$

差额来自：

| 来源 | CMF | UMF |
| --- | --- | --- |
| ① 区间 | $[M_{\min}, \min(M_{\max},M_{\rm cell})]$ | $[M_{\min}, M_{\max}]$ |
| ② $M_{\rm turn}$ | 逐格 $\log_{10}M_{\rm turn}[i]$ | 盒平均 $\log_{10}M_{\rm turn}^{\rm ave}$ |
| ③ 条件密度 | 逐格 $\delta_0$ | $\delta_0 = 0$（平均密度） |

`mean_fix_emissivities` 用一个比例把三者一起吸收：

```c
/* EmissivityFields.c:258-262 */
emissivity_fields->n_ion[idx] *= averages_global.n_ion / averages_emissivity_fields.n_ion;
```

$$
\text{比例} = \frac{\text{UMF 平均}}{\text{场平均}}
$$

所以 `fix_mean` 是**补偿**，不是验证。`fix_mean = 0` 时这三项偏差会原样留在输出里。

## 附7. 什么时候两者应当严格相等

三条同时成立时，比例应为 1，`fix_mean` 就是恒等操作：

1. $M_{\max} \le M_{\rm cell}$ —— 消除 ①；
2. `USE_METALLICITY = 0` 且 `USE_REIONIZATION_PHOTOHEATING_FEEDBACK = 0` —— $M_{\rm turn}$ 全场一致，消除 ②；
3. $\delta_0 \equiv 0$ —— 消除 ③。

反之，可用这条做**自检**：在满足 1–3 的配置下若比例明显偏离 1，说明积分实现或表格有问题，而非物理。

## 附8. 额外的不可比情形

条件积分有一段提前返回：

```c
/* hmf.c:1171-1177 */
if (delta2 > MAX_DELTAC_FRAC * get_delta_crit(params.HMF, sigma2, growthf)) {
    if (lnM_cond * (1 - FRACT_FLOAT_ERR) <= lnM2)
        return nion_fraction_acg(lnM_cond, &params) / exp(lnM_cond);
    return 0.;
}
```

当格子密度已超过塌缩阈值（该格整体已坍缩）时，函数直接返回"条件质量处一个晕"的贡献，**不再做质量积分**。此时：

- 没有 $M_{\min}/M_{\max}$ 的概念，整段区间被绕过；
- 与 UMF（始终是区间积分）完全不可比；
- 这些格子在 `mean_fix` 里仍被计入 `averages_emissivity_fields`，所以会拉偏整体比例。

高 $\delta$ 的格子（非线性区）越多，这一项越显著。

## 附9. 三条常见误读

| 误读 | 事实 |
| --- | --- |
| "两边传了同一组 $M_{\min},M_{\max}$，所以积分区间相同" | CMF 的实际上限是 $\min(M_{\max},M_{\rm cell})$，被 `sigma1 < sigma_cond` 截断 |
| "UMF 用平均 $\delta$，所以和 CMF 直接可比" | 还要加上 $M_{\rm turn}$ 的口径差（逐格 vs 盒平均） |
| "`fix_mean` 是在消除积分误差" | 它补偿的是**物理口径差**（区间截断、阈值不一致、条件化），数值误差不在其职责内 |

## 附10. 与图上节点的对应

| 图上模块 | 在本文里的角色 |
| --- | --- |
| `M_cell` | 条件尺度 **兼** CMF 的硬上限（第 4 节） |
| `sigma_cell` | $\sigma(M_{\rm cell})$，截断判据 `sigma1 < sigma_cond` 的右侧 |
| 冷却晕质量阈值场 | 逐格 $M_{\rm turn}$ 的来源；其盒平均进入 UMF |
| 条件积分 | 区间 $[M_{\min}, \min(M_{\max},M_{\rm cell})]$、逐格 $M_{\rm turn}$、逐格 $\delta_0$ |
| `get_uhmf_averages` | 区间 $[M_{\min}, M_{\max}]$、盒平均 $M_{\rm turn}$、$\delta_0=0$ |
| `mean_fix_emissivities` | 上面两者之比的施加者 |
