# 引力扰动 · 从线性生长到晕与源

> **这份文档只讲一件事：引力扰动在场与晕之间是怎么走的，以及代码在这条路上做了什么。**
>
> 与既有权威的分工（一事一文，本文不复制它们）：
>
> - **初始条件这个产物怎么逐步算出来**（k 空间抽样、共轭对称、高低分辨、vcb、2LPT 的代码流程）：见 [`INITIAL_CONDITIONS.md`](INITIAL_CONDITIONS.md)。
> - **晕查找器与质量函数的实现细节**（DexM 的标记逻辑、`DEXM_OPTIMIZE`、条件表）：见 [`physics-chain/modules/halocat.md`](physics-chain/modules/halocat.md)。
> - **本文**：物理链条的推导（§1–§4）、每一步落在代码哪一段的**逻辑**（§5）、量名对照（§6）、**每一步公式的解析形式**（§7）、文献（§8）。
>
> 行号只用于快速定位（随改动会失效）；**函数名 + 文件名才是稳定标识**。

---

## 0. 三十秒版

引力扰动在代码里是**同一个场的两副面孔**：

- **拉格朗日面孔**：初始（线性）密度场。**晕在这副面孔上数**——因为塌缩判据用的是线性外推量，而且质量由初始共动体积定义。
- **欧拉面孔**：把同一团物质的位移算进去之后的密度场。**辐射在这副面孔上传播**——光子走的是真实空间，判据里要用真实的重子密度。

两副面孔之间**只有一个位移场**，它本身又是密度场的泛函：

```text
δ0(q)  ──D(z)──▶  δ_L(q,z)  ──∇·Ψ = −δ_L──▶  x = q + Ψ  ──质量守恒──▶  δ_E(x,z) = 1/J − 1
   拉格朗日（数的对象）                位移（纯几何搬运）                   欧拉（辐射的对象）
```

**关键结论**：判据必须用拉格朗日面孔（欧拉面孔在塌缩处失去定义），辐射必须用欧拉面孔；两者靠同一个位移场联系，**而代码里的位移只做到二阶**——这是本文 §4 要说的近似边界。

---

## 1. 线性生长

### 1.1 演化方程与解

密度反差定义为 δ ≡ ρ/ρ̄ − 1。在 δ ≪ 1 的区域内，线性化的连续性方程 + 欧拉方程 + 泊松方程给出两个模式，其中增长模式是**空间形状不变、时间只乘一个因子**：

$$
\delta_L(\vec q,t) = D(t)\,\delta(\vec q)
$$

$\vec q$ 是拉格朗日（初始）坐标，$D(t)$ 是生长因子，代码里是 `dicke(z)`。

**这条式子是后面一切的起点**，它说明：

- 场的**形状**不随时间变，变的只是一个标量振幅；
- 高斯场经线性演化**仍是高斯场**，协方差整体乘 $D(t)^2$：$P_L(k,t)=D(t)^2P_L(k,0)$；
- 因此**统计信息在初始时刻就已经完整**，时间演化只是乘一个数。

### 1.2 功率谱：形状与高度

原初曲率扰动（无量纲谱）：

$$
\Delta^2_\zeta(k) = A_s\left(\frac{k}{k_{\rm pivot}}\right)^{n_s-1},\qquad k_{\rm pivot}=0.05\ \mathrm{Mpc}^{-1}
$$

物质转移函数 $T(k)$ 由 $\delta_m(\vec k)=T(k)\,\zeta(\vec k)$ 定义。物质功率谱：

$$
P(k) = \sigma_{\rm norm}\,\Delta^2_\zeta(k)\,\frac{T^2(k)}{k^3}, \qquad \Delta^2_m(k)\equiv\frac{k^3P(k)}{2\pi^2}
$$

- $T(k)$ 的**形状**由 $\Omega_mh^2$、$\Omega_b/\Omega_m$、$\Omega_\nu/\Omega_m$、$T_{\rm CMB}$ 决定；
- **高度**由 $\sigma_{\rm norm}$ 决定，两种锚法：给 $\sigma_8$ 时 $\sigma_{\rm norm}=[\sigma_8/\sigma(R_8;\sigma_{\rm norm}=1)]^2$；给 $A_s$ 时 $\sigma_{\rm norm}=2\pi^2$（$A_s$ 原样生效）。

### 1.3 方差与质量尺度

球内质量涨落的方差，以及质量与（**拉格朗日**）半径的字典：

$$
\sigma^2(R)=\int\frac{dk}{k}\,\Delta^2_m(k)\,W^2(kR),
\qquad
W(x)=\frac{3(\sin x-x\cos x)}{x^3}
$$

$$
R(M)=\left(\frac{3M}{4\pi\bar\rho_m}\right)^{1/3},\qquad \bar\rho_m=\Omega_m\rho_{\rm crit}
$$

注意 $R$ 是**初始共动坐标里的半径**——所以 $M\leftrightarrow R$ 是拉格朗日的字典（§4.3 会用到这一点）。

### 1.4 代码落点

| 物理量 | 函数（文件） |
| :--- | :--- |
| 参数就位（$T(k)$ 的形状与 $\sigma_{\rm norm}$） | `init_ps`（`cosmology.c`） |
| $P(k)$ 本体 | `power_in_k`（`cosmology.c`）——**是公式，随用随算，不是传下来的表** |
| $\sigma(R)$ 的积分核 | `dsigma_dk`（`cosmology.c`） |
| $\sigma(M)$ | `sigma_z0(M)`（`cosmology.c`）——每调一次做一次 GSL 积分，**不是查表** |
| 生长因子 $D(z)$ | `dicke(z)`（`cosmology.c`） |
| $M\leftrightarrow R$ | `MtoR` / `RtoM`（`cosmology.c`） |

---

## 2. 塌缩判据与堆叠（ESF）

### 2.1 球塌缩：$\delta_c$ 是"线性外推值"

球对称塌缩的解析解给出两个标志性时刻的**线性外推**振幅：最大膨胀（turn-around）时为 1.06；塌缩（collapse）时为

$$
\delta_c=\frac{3}{5}\left(\frac{3\pi}{2}\right)^{2/3}=1.686
$$

**塌缩那一刻真实密度是发散的**，$\delta_L=1.686$ 不是真实密度，而是"把线性外推推到塌缩时刻"所到达的值。这解释了为什么判据只能写在线性量上：它不是"假设此刻线性"，而是用球塌缩的解把"初始振幅"与"塌缩时刻"对应起来。

### 2.2 首次穿越 = 质量函数

平方尺度 $S\equiv\sigma^2(M)$ 随 $M$ 单调递减，所以可以把它当"时间轴"。质量函数来自高斯随机场在 $S$ 上的**首次穿越**分布：

$$
\frac{dn}{dM}=\frac{\bar\rho_m}{M}\left|\frac{dS}{dM}\right|f(S),
\qquad f(S)=-\frac{\partial}{\partial S}P\left(S_{\rm first\ crossing}\right)
$$

用单点超阈概率代替首次穿越，就是 Press–Schechter；严格做首次穿越（含云中云），是 Bond–Cole–Efstathiou–Kaiser。

### 2.3 时间只经一个数进来

判据写作

$$
\delta_L(R,\vec q,t)>\delta_c
\qquad\Longleftrightarrow\qquad
\nu\equiv\frac{\delta_c}{D(t)\,\sigma(M)}>1
$$

**整个时间依赖被压缩成 $\nu$ 这一个数**。场的形状不必随时间重算，红移只改一个标量：$D(t)$（等价地，改势垒 $\delta_c/D(t)$）。

### 2.4 近似的清单（只有三条）

| 近似 | 内容 | 谁承担误差 |
| :--- | :--- | :--- |
| 高斯性 | 初始场是高斯场 | 高阶非高斯性缺失（小尺度） |
| 势垒 | $B=\delta_c/D(t)$（或 moving barrier $B(S,t)$） | 椭球塌缩、潮汐、环境依赖 |
| $f(S)$ 的形式 | 用 N 体拟合的口径 | **非线性物理在这里被外部注入**，约 20%–30% |

**没有"场是否线性演化"这一条。** 场用的是线性场，这是定义域，不是近似。

### 2.5 "线性期"是一个误解：它是曲线 $k_{\rm nl}(z)$

模 $\vec k$ 是否线性取决于 $D(z)\delta_0(k)$ 与 1 的比较。定义非线性尺度：

$$
D(z)\,\sigma_0\!\left(R=\frac{1}{k_{\rm nl}}\right)=1
$$

- $k<k_{\rm nl}(z)$：该尺度**至今仍线性**（例如 $\sigma_8=0.8<1$，8 $h^{-1}$Mpc 上的场到现在还是线性的）；
- $k>k_{\rm nl}(z)$：该尺度已经非线性。

所以不存在"线性时代"；任何时刻都是"大尺度线性 + 小尺度非线性"的混合。

对**给定质量的晕**，相关的那条尺度对应的"线性窗口"是从初始时刻到**它自己的塌缩时刻**：

$$
D(t_c)\,\sigma(M)=\delta_c
\qquad\Longrightarrow\qquad
t_c=t_c(M)
$$

小质量晕（$M\sim10^6M_\odot$）在 $z\sim10$–$20$ 塌缩，大质量晕（$M\sim10^{13}M_\odot$）在 $z\sim0$；**每个质量有自己的窗口，且这个窗口覆盖了它形成之前的全部历史**。

### 2.6 代码落点

`ComputeHaloCatalog`（`HaloCatalog.c`）只吃 `InitialConditions`（**不是** `PerturbedField`）：

```text
hires_density（z=0 外推的线性场）
   │  FFT
   ▼
for 每一级半径 R:
     filter_box(..., HALO_FILTER, R, 0.)      ← 在 R 上平滑
     delta_m = δ·dicke(redshift)              ← 红移只在这里进来（一个标量乘法）
     if (delta_m > delta_crit && !forbidden)  → 标记 in_halo、记下质量
```

**判据逐字就是 §2.3 的那条式子**：场不变，红移只改乘数；能量化的等价写法是把势垒改成 $\delta_c/D(z)$。

---

## 3. 从拉格朗日到欧拉

### 3.1 位移与 Jacobian

粒子从初始位置 $\vec q$ 被搬到

$$
\vec x(\vec q,t)=\vec q+\vec\Psi(\vec q,t)
$$

局部体积元之比由 Jacobian 给出，而密度就是它的倒数：

$$
1+\delta_E(\vec x,t)=\frac{1}{J(\vec q,t)},
\qquad
J=\det\left(\delta_{ij}+\frac{\partial \Psi_i}{\partial q_j}\right)
$$

### 3.2 质量守恒（严格的表述）

把初始密度看作测度 $\mu_i$：$d\mu_i=\bar\rho_m\,(1+\delta(\vec q))\,d^3q$。质量守恒即

$$
\mu_t(A)=\mu_i\!\left(\Phi_t^{-1}(A)\right),
\qquad
\mu_t=(\Phi_t)_*\,\mu_i
$$

即 $\mu_t$ 是 $\mu_i$ 在位移映射下的**前推测度**。$\Phi_t$ 局部可逆时，$\mu_t$ 对 $d^3x$ 绝对连续，密度就是 $1/J$。

**离散形式**：把每个拉格朗日单元的量按权重和为 1 的核分给邻居格子，总质量自动守恒——代码里 CIC 的 8 个权重之和恒为 1，就是这条积分式的实现。

### 3.3 位移场是密度场的泛函

位移不是独立自由度。由连续性方程

$$
\nabla_q\cdot\vec\Psi=-\delta_L(\vec q,t)
\qquad\Longrightarrow\qquad
\vec\Psi(\vec k,t)=\frac{i\vec k}{k^2}\,\delta_L(\vec k,t)
$$

所以"欧拉场由位移场生成"与"欧拉场由线性场生成"是同一句话。整条链只有一个初始场：

$$
\delta_0(\vec q)\ \longrightarrow\ \delta_L\ \longrightarrow\ \vec\Psi\ \longrightarrow\ \vec x=\vec q+\vec\Psi\ \longrightarrow\ \delta_E=\frac{1}{J}-1
$$

四步依次是：乘生长因子 $D(t)$；由 $\vec\Psi=\nabla^{-2}(-\delta_L)$ 造位移；把 $D(t)-D(t_{\rm ic})$ 倍的位移加到位置上；对 $\vec q\mapsto\vec x$ 求逆得到欧拉密度。

### 3.4 代码落点

| 环节 | 函数（文件） | 物理内容 |
| :--- | :--- | :--- |
| 造初始高斯场 | `sample_ic_modes`（`InitialConditions.c`） | 用 $P(k)$ 在 k 空间抽样，得到 δ₀；**振幅未乘生长因子**，即存的是 z=0 外推值 |
| 由同一密度场造位移 | `compute_velocity_fields` / `compute_velocity_fields_2LPT`（`InitialConditions.c`） | 在 k 空间对 δ₀ 做 $\nabla^{-2}\nabla$，得 $\vec\Psi$（+2LPT 修正） |
| 位移映射本身 | `move_grid_masses`（`map_mass.c`） | 把拉格朗日单元的质量按核搬到欧拉格子；位移因子取 $D(z)-D(z_{\rm ic})$ |
| 欧拉密度场 | `ComputePerturbedField`（`PerturbedField.c`） | 两条分支：`PERTURB_ALGORITHM == 0` 时直接 $D(z)\delta_0$（纯线性）；否则用位移映射 |
| 原子核（撒点） | `do_cic_interpolation_*`（`map_mass.c`） | 权重和为 1，等价于 §3.2 的测度前推 |

**IC 的振幅口径**（容易搞错）：`hires_density` 与 `hires_v*` 都存 **z=0 外推值**，所以

- 要得到红移 $z$ 的线性场：乘 $D(z)$（`HaloCatalog.c` 的判据、`PerturbedField.c` 的纯线性分支）；
- 要得到从 $z_{\rm ic}$ 到 $z$ 的位移：乘 $D(z)-D(z_{\rm ic})$（位移映射与晕的位置搬运）。

---

## 4. 近似在哪里失效

### 4.1 $J=0$：欧拉密度不再是函数

$J$ 可以变号过零（caustic / shell crossing）。此时：

- 映射 $\vec q\mapsto\vec x$ **失去单射性**：多个拉格朗日单元落进同一欧拉位置；
- $1/J$ 发散且**多值**；
- 测度 $\mu_t$ 仍然有定义，但它出现**奇异部分**，不再对 $d^3x$ 绝对连续——"$\delta_E(\vec x)$ 这个函数"不存在。

**这是不能用欧拉场做 ESF 的第一个理由**：ESF 需要输入是一个逐点有定义的随机场。

### 4.2 欧拉场非高斯

$1/J$ 是 $\partial\Psi$ 的**非线性**函数。即使 δ₀ 严格高斯，$\delta_E$ 也不是高斯场，其两点函数与 $P_L(k)$ 的窗积分无关。于是 $\sigma^2(R)=\int\frac{dk}{k}\Delta^2_mW^2$ **对它无定义**，ESF 的推导前提（单点高斯 + $S$ 的首次穿越结构）全部失效。

### 4.3 质量是拉格朗日量

**质量 = 平均密度 × 该物质占的初始（共动）体积**

$$
M=\bar\rho_m\,V_{\rm L}
$$

$M\leftrightarrow R$ 是一一对应的**拉格朗日**字典。在欧拉空间，一个格子的密度不决定"那里形成了多少质量"（同一处可能叠了多个拉格朗日单元）。所以"数晕"这件事只能在拉格朗日空间做。

### 4.4 代码的两处截断

**(a) 位移只做到二阶**

$$
\vec\Psi_{\rm code}=\vec\Psi^{(1)}+\vec\Psi^{(2)}
\qquad\Longrightarrow\qquad
\frac{1}{J_{\rm code}}-\frac{1}{J}=O(\delta^3)
$$

二阶以上与**多流（shell crossing 之后）**全部缺失，连续性方程只满足到二阶。在 $|\nabla\vec\Psi|\sim1$ 处误差升为量级一。

**(b) 两条路径锚在不同校准上，彼此无自洽约束**

| 路径 | 依赖什么 |
| :--- | :--- |
| 晕的个数（§2） | $f(S)$ 的 **N 体拟合**（Sheth–Tormen / Tinker / Watson 口径） |
| 欧拉密度（§3） | **2LPT** 的 Jacobian，$1/J^{(2)}-1$ |

二者之间**没有任何方程要求相容**。只有两处必然吻合：

- $\delta\ll1$ 的极限：$J\to1-\delta_L$，于是 $1/J-1\to\delta_L$，两副面孔**恒等**（这正是 `PERTURB_ALGORITHM == 0` 那一支的情形）；
- $\langle\delta_E\rangle=0$（质量守恒）。

### 4.5 失效尺度重合

$J\to0$ 的判据是 $|\nabla\vec\Psi|\sim1$，对顶帽球即 $\delta_L\sim1$；而 ESF 的判据在 $\delta_L=1.686$。

**两条路径各自被使用的尺度，正好是它们各自失效的尺度**，而且误差**不互相抵消**（一个进 $f(S)$，一个进 $J^{(2)}$）。实践后果是："晕在哪、有多大"与"那里密度多高、光子被谁吸收"之间没有严格的自洽性保证；这个不一致通常小于质量函数本身的校准误差，但它是半数值方案的结构性代价。

---

## 5. 代码逻辑（全景）

```text
① 造场           sample_ic_modes                       P(k) ──▶ 高斯 δ0
② 造位移         compute_velocity_fields[_2LPT]        δ0 ──▶ Ψ（+2LPT）
③ 存量           ComputeInitialConditions              hires_density = δ0；hires_v* = Ψ
                       │
      ┌────────────────┴─────────────────────┐
      ▼ 拉格朗日面孔                          ▼ 位移
④ 数晕           ComputeHaloCatalog            ⑤ 造欧拉密度   ComputePerturbedField
   （在 δ0 上按 R 滤波，δ0·D(z) 与 δc 比）         （ALGORITHM=0：D(z)δ0；否则位移映射）
      │                                              │  ──▶ perturb_field->density
      ▼ 晕（质量 + 拉格朗日位置）                     ▼ 欧拉面孔
⑥ 搬位置         ComputePerturbedHaloCatalog   ⑦ 源的撒点   move_halos_onto_grid 等
   （用同一个 Ψ）                                  （用同一个 Ψ）
      │                                              │
      ▼                                              ▼
   欧拉空间的晕位置                            欧拉网格上的源场
                                                      │
                                                      ▼ 电离盒 / 自旋温度盒 / 亮温盒
```

**每一步一句话**：

| 步 | 做什么 | 关键函数 |
| :--- | :--- | :--- |
| ① | 用 $P(k)$ 在 k 空间抽高斯场（z=0 外推振幅），回到实空间 → `hires_density` | `sample_ic_modes` |
| ② | 对同一份 δ₀ 在 k 空间做 $\nabla^{-2}\nabla$ → 位移场（可选 2LPT） | `compute_velocity_fields` / `..._2LPT` |
| ③ | 把 δ₀ 与 Ψ 存进结构体，并同时给出低分辨（滤波后）版本 | `ComputeInitialConditions` |
| ④ | **在 δ₀ 上做 ESF**：逐级 R 滤波 → 与 $\delta_c/D(z)$ 等价的形式比较 → 标记归属、赋质量 | `ComputeHaloCatalog`（+ `check_halo`、`filter_box`） |
| ⑤ | 用 Ψ 把拉格朗日单元的质量搬到欧拉格点；或（`ALGORITHM == 0`）直接放大 | `ComputePerturbedField`、`move_grid_masses` |
| ⑥ | 用**同一个** Ψ 把晕搬到欧拉位置 | `ComputePerturbedHaloCatalog` |
| ⑦ | 用**同一个** Ψ 把晕的性质（恒星质量、电离光子、SFR、X 射线）撒到欧拉网格 | `map_mass.c` 的 `do_cic_interpolation_*` 调用者 |

**谁用哪副面孔**（这张表是本文的落点）：

| 计算 | 用哪个场 | 为什么 |
| :--- | :--- | :--- |
| 晕的存在、质量、HMF 积分 | **拉格朗日**（`hires_density`） | 判据是线性外推量；质量由初始体积定义 |
| 晕的位置、源的撒点 | **位移场**（`hires_v*`） | 质量是拉格朗日量，位置是欧拉量 |
| 电离判据、复合、X 射线吸收、亮温 | **欧拉**（`perturb_field->density`） | 光子走真实空间；判据里要真实重子密度 |
| 全局平均（Q_HI、平均 Nion） | 任一（两者平均后一致） | 平均去掉了位移带来的重排 |

---

## 6. 量名对照

| 物理量 | 代码名 | 说明 |
| :--- | :--- | :--- |
| 初始（线性）密度场 | `hires_density` | **z=0 外推振幅**；用时要乘 $D(z)$ |
| 位移/速度场（一阶、二阶） | `hires_vx/vy/vz`、`hires_vx_2LPT/...` | 同样存 z=0 外推值；位移因子取 $D(z)-D(z_{\rm ic})$ |
| 生长因子 | `dicke(z)` | $D(z)$ |
| 欧拉密度场 | `perturb_field->density` | 电离/自旋温度/亮温的输入 |
| 塌缩阈值 | `delta_crit` | §2.1 的 1.686 |
| 平滑窗 | `HALO_FILTER`（用于 `filter_box`） | 半径 $R$ 上的滤波 |
| 方差 | `sigma_z0(M)` | 现算积分，不是表 |
| 质—径换算 | `MtoR` / `RtoM` | 拉格朗日口径 |
| 晕归属标记 | `in_halo`、`forbidden` | DexM 的两个布尔盒子 |
| 初始红移 | `INITIAL_REDSHIFT` | 位移的参考时刻 $z_{\rm ic}$ |
| 位移算法开关 | `PERTURB_ALGORITHM`（0 / 1 / 2） | 0 = 纯线性放大；1 = Zeldovich；2 = +2LPT |
| 位移是否在高分辨网格上做 | `PERTURB_ON_HIGH_RES` | 影响小尺度精度，不改物理 |

---

## 7. 每一步公式的解析形式

§1–§4 给的是推导与逻辑；本节把链条上**每一个量**的解析式写全，并逐条对上函数名。按计算顺序排列，下游的输入就是上游的输出。

### 7.1 背景量

$$H(z)=H_0\sqrt{\Omega_m(1+z)^3+\Omega_r(1+z)^4+\Omega_\Lambda}$$

$$\bar\rho_m=\Omega_m\rho_{\rm crit},\qquad \bar\rho_b=\Omega_b\rho_{\rm crit}$$

生长因子（`dicke`；平坦 ΛCDM 用 Liddle 拟合，开放零 Λ 用 Peebles 解，EdS 为 $D=(1+z)^{-1}$）：

$$\omega(z)=\frac{\Omega_m(1+z)^3}{\Omega_\Lambda+\Omega_m(1+z)^3+\Omega_r(1+z)^4}$$

$$
g(\omega)=\frac{2.5\,\omega}{\frac{1}{70}+\omega\frac{209-\omega}{140}+\omega^{4/7}},\qquad
D(z)=\frac{g[\omega(z)]}{(1+z)\,g[\omega(0)]}
$$

### 7.2 原初谱与转移函数

$$\Delta^2_\zeta(k)=A_s\left(\frac{k}{k_{\rm pivot}}\right)^{n_s-1},\qquad k_{\rm pivot}=0.05\ \mathrm{Mpc}^{-1}$$

EH 拟合（`transfer_function_EH`）。记 $\theta=T_{\rm CMB}/2.7$、$s$ 为声视界、$f_\nu=\Omega_\nu/\Omega_m$：

$$
q=\frac{k\theta^2}{\Omega_mh^2},\qquad
\gamma_{\rm eff}=\sqrt{\alpha_\nu}+\frac{1-\sqrt{\alpha_\nu}}{1+(0.43ks)^4},\qquad
q_{\rm eff}=\frac{q}{\gamma_{\rm eff}}
$$

$$
L=\ln(e+1.84\beta_c\sqrt{\alpha_\nu}q_{\rm eff}),\qquad
C=14.4+\frac{325}{1+60.5q_{\rm eff}^{1.11}}
$$

$$
T_{\rm EH}=\frac{L}{L+Cq_{\rm eff}^2}\left[1+\frac{1.2f_\nu^{0.64}N_\nu^{0.3+0.6f_\nu}}{q_\nu^{-1.6}+q_\nu^{0.8}}\right],\qquad
q_\nu=\frac{3.92q}{\sqrt{f_\nu/N_\nu}}
$$

（式中的 $e$ 是自然常数，代码里用 `math.h` 的 `M_E`。）

$$
P(k)=\sigma_{\rm norm}\Delta^2_\zeta(k)\frac{T_c^2(k)}{k^3},\qquad
T_c=k^2T_{\rm EH}
$$

乘 $k^2$ 是把"$k\to0$ 时 $T\to1$"的 EH 口径换算到 CLASS 的 $d_m$ 口径。开启相对速度时再乘平均压制：

$$P\to P\left[1-A_{\rm VCB}\exp\left(-\frac{\ln^2(k/K_{\rm P})}{2\sigma_{\rm K}^2}\right)\right],\qquad A_{\rm VCB}=0.24$$

（代码名 `A_VCB_PM`、`KP_VCB_PM`、`SIGMAK_VCB_PM`。）

### 7.3 方差与质量尺度

$$W(x)=\frac{3(\sin x-x\cos x)}{x^3}$$

$$\sigma^2(R)=\int_{10^{-99}/R}^{350/R}\frac{dk\,k^2P(k)}{2\pi^2}W^2(kR)$$

$$
R(M)=\left(\frac{3M}{4\pi\bar\rho_m}\right)^{1/3},\qquad
M(R)=\frac{4\pi}{3}\bar\rho_mR^3
$$

振幅归一化。两个锚只能选一个，下面用 $\tilde\sigma$ 表示未归一化时算出的值。

$$\sigma_{\rm norm}=\left[\frac{\sigma_8}{\tilde\sigma(R_8)}\right]^2,\qquad R_8=\frac{8}{h}\ \mathrm{Mpc}$$

给 $A_s$ 时：

$$\sigma_{\rm norm}=2\pi^2$$

### 7.4 阈值与质量函数

$$\sigma_z(M)=D(z)\sigma(M),\qquad \nu=\frac{\delta_c}{\sigma_z(M)},\qquad \delta_c=1.686$$

阈值口径（`get_delta_crit`）：HMF=1（ST）用移动势垒形式；HMF=4（Delos）用 $\delta_c=1.5$；其余用常数 1.686。

本仓约定：`unconditional_hmf` 返回 $\bar\rho_m^{-1}\,dn/d\ln M$，解析式为

Press-Schechter 口径：

$$
\bar\rho_m^{-1}\frac{dn}{d\ln M}
=\sqrt{\frac{2}{\pi}}\frac{\delta_c}{\sigma_z^2}\left|\frac{d\sigma_z}{d\ln M}\right|e^{-\delta_c^2/2\sigma_z^2}
$$

Sheth-Tormen 口径：

$$
\bar\rho_m^{-1}\frac{dn}{d\ln M}
=\frac{A}{\sigma_z}\left|\frac{d\sigma_z}{d\ln M}\right|\sqrt{\frac{2}{\pi}}\left(1+\hat\nu^{-2p}\right)\hat\nu\,e^{-\hat\nu^2/2},\qquad
\hat\nu=\frac{\sqrt{a}\delta_c}{\sigma_z}
$$

$$a=0.73,\qquad p=0.175,\qquad A=0.353$$

### 7.5 塌缩分数

**无条件**（`Fcoll_General`，核 `u_fcoll_integrand`，即 $M$ 乘上面的核）：

$$f_{\rm coll}(>M_{\min},z)=\int_{\ln M_{\min}}^{\ln M_{\max}}M\left[\bar\rho_m^{-1}\frac{dn}{d\ln M}\right]d\ln M$$

**条件**（给定半径 $R$ 内的密度反差 $\delta$）。EPS 口径有闭式（`FgtrM_bias_fast`）：

$$f_{\rm coll}(\delta,R)=\frac{1}{2}\,\mathrm{erfc}\left[\frac{\delta_c-\delta}{\sqrt2\,D(z)\sqrt{\sigma^2(M_{\min})-\sigma^2(M_{\max})}}\right]$$

ST / Delos 口径改用条件质量函数积分（`conditional_hmf`，核 `c_fcoll_integrand`）：

$$f_{\rm coll}(\delta,R)=\int_{\ln M_{\min}}^{\ln M_{\max}}M\left[\bar\rho_m^{-1}\frac{dn}{d\ln M}\bigg|_{\delta}\right]d\ln M$$

**逐格累积**（`Splined_Fcoll` → `unnormalised_nion`，封顶 1；下限 $f_{\rm limit}$ 取 $Z_{\rm HEAT\_MAX}$ 处的同名积分）：

$$
\mathcal{F}_{\rm cum}(R,\vec x,z)=\min\left[1,\
\mathcal{F}_{\rm cum}(R,\vec x,z_{\rm prev})+\mathcal{F}_{\rm coll}(R,\vec x,z)-\mathcal{F}_{\rm coll}(R,\vec x,z_{\rm prev})\right]
$$

### 7.6 从晕质量到电离光子：五个量与它们的乘积

这五个量的分工是本节的重点：**前三个是参数（只含锚点值），后两个是产物（含质量依赖）**。

| 量 | 物理 | 参数 / 字段名 | 解析式 |
| :--- | :--- | :--- | :--- |
| $f_\star$ | 恒星形成效率：晕内重子有多少变成恒星 | `F_STAR10`、`ALPHA_STAR`、`F_STAR7_MINI`、`ALPHA_STAR_MINI` → `fstar_10`、`alpha_star`、`fstar_7`、`alpha_star_mini` | 见下 |
| $f_{\rm esc}$ | 逃逸份额：电离光子逃出晕的比例 | `F_ESC10`、`ALPHA_ESC`、`F_ESC7_MINI` → `fesc_10`、`alpha_esc`、`fesc_7` | 见下 |
| $N_\gamma$ | **每恒星重子**产生的电离光子数 | `POP2_ION`、`POP3_ION` → `pop2_ion`、`pop3_ion` | 常数 |
| $\rho_\star$ | 恒星质量密度 | `stellar_mass`（逐晕）、`halo_stars`（场，需 `EXTRA_HALOBOX_FIELDS`） | 见下 |
| $n_{\rm ion}$ | 电离光子产出密度（场） | `boxes->n_ion[]` | 见下 |

**逐晕路径**（`set_halo_properties` → `get_halo_stellarmass`）：

$$
M_\star=M_h\frac{\Omega_b}{\Omega_m}f_\star(M_h),
\qquad
\dot M_\star=\frac{M_\star}{t_\star\,t_h}
$$

$$
f_\star(M)=\min\left[f_{\star,10}\left(\frac{M}{10^{10}}\right)^{\alpha_\star}
e^{-M_{\rm turn}^{\rm acg}/M+\sigma_\star r_\star-\sigma_\star^2/2},\ 1\right]
$$

$$
f_\star^{\rm mini}(M)=\min\left[f_{\star,7}\left(\frac{M}{10^{7}}\right)^{\alpha_\star'}
e^{-M_{\rm turn}^{\rm mcg}/M-M/M_{\rm acg}+\sigma_\star r_\star-\sigma_\star^2/2},\ 1\right]
$$

$$
f_{\rm esc}(M)=\min\left[f_{\rm esc,10}\left(\frac{M}{10^{10}}\right)^{\alpha_{\rm esc}},\ 1\right],
\qquad
f_{\rm esc}^{\rm mini}(M)=\min\left[f_{\rm esc,7}\left(\frac{M}{10^{7}}\right)^{\alpha_{\rm esc}},\ 1\right]
$$

$$N_\gamma^{\rm halo}=M_\star N_\gamma^{\rm pop2}f_{\rm esc}+M_\star^{\rm mini}N_\gamma^{\rm pop3}f_{\rm esc}^{\rm mini}$$

三点容易错：

- ACG 与 MCG **共用** `alpha_esc`（没有单独的 mini 逃逸斜率），但锚点不同（`fesc_10` vs `fesc_7`）；
- $\sigma_\star$ 是 $f_\star$ 的对数正态散度，$r_\star$ 是标准高斯随机数；`scaling_median` 为真时去掉 $-\sigma_\star^2/2$（取中位数而非均值）；
- 逐晕路径撒进网格的是**绝对质量**（$M_\odot$），除以格体积即为 $\rho_\star$；不要再用 `prefactor_stars`。

**积分路径**（`HaloBox`；`nion_fraction` / `sfr_fraction`）——形状核：

$$w(M)=M\left(\frac{M}{10^{10}}\right)^{\alpha_\star+\alpha_{\rm esc}}e^{-M_{\rm turn}^{\rm acg}/M}$$

$$
w^{\rm mini}(M)=M\left(\frac{M}{10^{7}}\right)^{\alpha_\star'+\alpha_{\rm esc}}
e^{-M/M_{\rm acg}}e^{-M_{\rm turn}^{\rm mcg}/M}
$$

`log_scaling_PL_limit` 只返回相对锚点的幂律（$\alpha\ln(M/M_{\rm pivot})$，超额时比值变 $1/f_{\rm norm}$，对应 $f\to1$），**锚点值不在核里**，而是单独乘回来：

$$\rho_\star^{\rm eff}=\rho_{\rm crit}\Omega_bf_{\star,10}\int_{\ln M_{\min}}^{\ln M_{\max}}w(M)\left[\bar\rho_m^{-1}\frac{dn}{d\ln M}\right]d\ln M$$

$$
\zeta=f_{\star,10}f_{\rm esc,10}N_\gamma^{\rm pop2},
\qquad
\zeta f_{\rm coll}\bigg|_{\rm eff}=\zeta\int_{\ln M_{\min}}^{\ln M_{\max}}w(M)\left[\bar\rho_m^{-1}\frac{dn}{d\ln M}\right]d\ln M
$$

$$n_{\rm ion}=\bar\rho_b\,\zeta f_{\rm coll}\bigg|_{\rm eff}$$

代码里的换算因子就是 `prefactor_nion = RHOcrit*OMb*fstar_10*fesc_10*pop2_ion`。

MCG 支锚点改 $10^7$，并多一个高端截断 $e^{-M/M_{\rm acg}}$（$M_{\rm acg}=T_{\rm toM}(z,10^4{\rm K},\mu=0.59)$）。

**量纲与读法**：

- $N_\gamma$（`POP2_ION`、`POP3_ION`）是**参数**，单位是"光子 / 恒星重子"；
- `n_ion` 是**场**，是光子产出密度（每 comoving Mpc³ 的等价量），已含 $f_\star$、$f_{\rm esc}$、$N_\gamma$ 三者；
- 要得到"每重子的电离光子数"（判据真正用的无量纲量），必须再除以该处重子密度：`IonisationBox.c` 的 $1/[\rho_{\rm crit}\Omega_b(1+\delta)]$；
- 这也是拉格朗日路径下 `ion_eff_factor = 1` 的原因：$\zeta$ 已经被乘进 `n_ion` 了（`IonisationBox.c:171-175` 的注释即此意）。

### 7.7 电离判据

$$
\zeta f_{\rm coll}^{\rm acg}(R)+\zeta_{\rm mini}f_{\rm coll}^{\rm mcg}(R)>
\left(1-x_{\rm HII}^{\rm Xray}\right)\left(1+\bar n_{\rm rec}\right)
$$

即"某半径内的电离光子数 ≥ 该范围内的中性原子数 + 复合数"。

### 7.8 解析量 ↔ 函数名

| 解析量 | 函数 / 字段 |
| :--- | :--- |
| $H(z)$、$D(z)$ | `hubble`、`dicke` |
| $P(k)$ | `power_in_k` |
| $T_{\rm EH}$ | `transfer_function_EH` |
| $\sigma^2(R)$ | `sigma_z0`（核 `dsigma_dk`） |
| $R(M)$ | `MtoR` / `RtoM` |
| $\delta_c$ | `delta_c_sph`、`delta_c_delos`、`get_delta_crit` |
| $\bar\rho_m^{-1}dn/d\ln M$ | `unconditional_hmf`（`dNdlnM_PS`、`dNdlnM_st`、`dNdlnM_WatsonFOF`、`dNdlnM_Delos`） |
| 条件质量函数 | `conditional_hmf`、`FgtrM_bias_fast`、`EvaluateFcoll_delta` |
| $f_{\rm coll}$（无条件） | `Fcoll_General`（核 `u_fcoll_integrand`） |
| $f_\star$、$\rho_\star$ | `get_halo_stellarmass`、`EvaluateSFRD_Conditional` |
| $f_{\rm esc}$、$N_\gamma$ | `set_halo_properties`、`pop2_ion` / `pop3_ion` |
| 形状核 | `nion_fraction` / `nion_fraction_mini` |
| $\zeta f_{\rm coll}$ | `Nion_General`、`EvaluateNion_Conditional`、`EvaluateNionTs` |
| $\zeta$ | `ion_eff_factor_gl`、`ION_EFF_FACTOR`、`HII_EFF_FACTOR` |

## 8. 参考文献

**线性生长与微扰论**

- Bernardeau, Colombi, Gaztañaga & Scoccimarro 2002, Phys. Rep. 367, 1 —— LPT 与 Jacobian 的严格处理（§2.1 位移、§5 多流）：https://arxiv.org/abs/astro-ph/0112551

**球塌缩与阈值**

- Gunn & Gott 1972, ApJ 176, 1 —— 球塌缩与 shell crossing：https://ui.adsabs.harvard.edu/abs/1972ApJ...176....1G/abstract
- Peebles 1980, *The Large-Scale Structure of the Universe*, §19 —— $\delta_c$ 的推导

**ESF**

- Press & Schechter 1974, ApJ 187, 425：https://doi.org/10.1086/152650
- Bond, Cole, Efstathiou & Kaiser 1991, ApJ 379, 440 —— 首次穿越的严格化：https://doi.org/10.1086/170520
- Zentner 2007, IJMPD 16, 763 —— 教学式综述：https://arxiv.org/abs/astro-ph/0611454

**势垒与质量函数标定**

- Sheth & Tormen 1999, MNRAS 308, 119：https://arxiv.org/abs/astro-ph/9901122
- Sheth, Mo & Tormen 2001, MNRAS 323, 1 —— 椭球塌缩 / moving barrier：https://arxiv.org/abs/astro-ph/9907024
- Jenkins et al. 2001, MNRAS 321, 372：https://arxiv.org/abs/astro-ph/0005260
- Tinker et al. 2008, ApJ 688, 709：https://arxiv.org/abs/0803.2706
- Watson et al. 2013, MNRAS 433, 1230：https://arxiv.org/abs/1302.2886

**Zeldovich 近似、caustic 与多流**

- Zel'dovich 1970, A&A 5, 84：https://ui.adsabs.harvard.edu/abs/1970A&A.....5...84Z/abstract
- Arnold, Shandarin & Zel'dovich 1982, MNRAS 199, 1067 —— caustic 分类：https://ui.adsabs.harvard.edu/abs/1982MNRAS.199.1067A/abstract
- Shandarin & Zel'dovich 1989, Rev. Mod. Phys. 61, 185：https://doi.org/10.1103/RevModPhys.61.185

**2LPT 与其截断**

- Scoccimarro 1998, MNRAS 299, 1097：https://arxiv.org/abs/astro-ph/9711187
- Crocce, Pueblas & Scoccimarro 2006, MNRAS 373, 369：https://arxiv.org/abs/astro-ph/0606505

**21cmFAST 自己的做法**

- Mesinger & Furlanetto 2007, ApJ 669, 663 —— DexM：在初始（线性）密度场上做 ESF，再用 Zeldovich 位移：https://arxiv.org/abs/0704.0946
- Mesinger, Furlanetto & Cen 2011, MNRAS 411, 955 —— 21cmFAST 主体：https://arxiv.org/abs/1003.3878
- Murray et al. 2020 —— 21cmFAST v3：https://arxiv.org/abs/2010.15121

**半数值再电离里"用 ESF 在密度场上找电离区"**

- Furlanetto, Zaldarriaga & Hernquist 2004, ApJ 613, 1：https://arxiv.org/abs/astro-ph/0403697
