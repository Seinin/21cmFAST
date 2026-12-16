# 21cmFAST 源项积分

只回答三件事：**积分的形式与上下限**、**各自被积的权重**（区分质量依赖与否）、**积分之间的复用关系**。

---

## 1 积分形式与上下限

### 1.1 统一形式

$$
Q(\mathbf x,z)=\int_{\ln M_{\min}(z)}^{\ln M_{\max}}
\left.\frac{dn}{d\ln M}\right|_{\delta(\mathbf x),z}
q_Q(M;z)\,d\ln M
$$

| 符号 | 含义 | 量纲 |
| :-- | :-- | :-- |
| $dn/d\ln M$ | 条件晕数密度 | Mpc⁻³ |
| $\delta(\mathbf x)$ | 该格物质过密度，只改变条件质量函数（CMF）的形状 | — |
| $q_Q(M;z)$ | 单个晕对 $Q$ 的贡献 | 随 $Q$ 而变 |

**代码内部积分的是 $dN/d\ln M\equiv dn/(\bar\rho_m d\ln M)$**（量纲 $M_\odot^{-1}$），见 `c_mf_integrand` 直接返回 `conditional_hmf`、`u_mf_integrand` 直接返回 `unconditional_hmf`；各 `*_unconditional` 函数最后再乘 `RHOcrit*OMm` 换回数密度。**本文一律写成 $dn$ 口径，把 $1/\bar\rho_m$ 显式放进 $q_Q$，与代码严格等价。**

**唯一的约定**：CMF 的归一化分母固定为 $\bar\rho_m$，所以上式给出的是"相对平均密度"的积分。欧拉源模型在外层再乘 $(1+\delta)$，拉格朗日源模型靠多个质量元落进同一输出格实现。**除此之外没有第二套口径。**

### 1.2 下限 $M_{\min}$

由 `minimum_source_mass(z, xray)` 给出（`hmf.c:1547`），分三支：

| 条件 | 基值 |
| :-- | :-- |
| `USE_MCGS` | `M_MIN_INTEGRAL` $=10^5\,M_\odot$（覆盖其余选项） |
| `M_MIN_in_Mass` | `M_TURN_STELLAR_FEEDBACK`（直接给质量） |
| 其余 | $M_{\rm vir}(z,T_{\rm vir}^{\min},\mu)$，$\mu=1.22$（$T<10^4$K）或 $0.6$（$T\ge10^4$K） |

**$T_{\rm vir}^{\min}$ 对两类场不同（仅第三支生效，`xray` 参数在这里起作用）：**

- 电离源 → `ION_Tvir_MIN`
- X 射线源 → `X_RAY_Tvir_MIN`

**基值再乘截断因子：**

$$\ln M_{\min}=\ln\!\left(\frac{M_{\rm base}}{\text{min\_factor}}\right),
\qquad
\text{min\_factor}=
\begin{cases}50 & \text{质量依赖模型且非 MCG}\\[2pt] 1 & \text{其余（硬截断）}\end{cases}$$

质量依赖核含 $e^{-M_{\rm turn}/M}$，下限压低 50 倍才能把指数尾积完整；硬截断模型的下限本身就是源质量阈值，不能再压。

### 1.3 上限 $M_{\max}$

| 情形 | $M_{\max}$ |
| :-- | :-- |
| 默认 | `M_MAX_INTEGRAL` $=10^{16}\,M_\odot$ |
| `DEXM_ESF` | 一格体积对应的质量 $M(\ell_{\rm cell})$ |
| `CHMF_SAMPLER` | `SAMPLER_MIN_MASS`（更高的晕由采样器单独处理） |

---

## 2 被积权重汇总

**积分项之间没有顺序约束**：每个场的权重不同，各自独立积分，先后不影响结果。**有顺序的只有派生项**——它们直接读上游的场值，必须排在其后。（`get_cell_integrals` 里看到的先后只是代码书写顺序。）

### 2.1 质量依赖模型（下表为 ACG 支）

$q_Q$ 全部显式带 $1/\bar\rho_m$——因为积分变量是**体积**数密度，而输出多要**每单位质量**的量。

**下表只写 ACG（Pop II）**：质量截断用 $M_{\rm turn,acg}$，归一用 $F_{\star10}$、$\alpha_\star$、$F_{\rm esc10}$、`POP2_ION`。MCG 是另一支（低质量端、高质量端、pivot、光子产额都不同），展开见 §2.1.1。

| 类型 | 场 | $q_Q^{\rm ACG}(M;z)$ | 量纲 | 约束 |
| :-- | :-- | :-- | :-- | :-- |
| 积分 | $n_{\rm ion}$ | $\dfrac{N_\gamma}{\bar\rho_m}\,M\,f_\star(M)\,f_{\rm esc}(M)\,e^{-M_{\rm turn,acg}(z)/M}$ | Mpc³ | 无 |
| 积分 | $\dot\rho_\star$ | $\dfrac{\bar\rho_b}{\bar\rho_m t_\star}\,M\,f_\star(M)\,e^{-M_{\rm turn,acg}(z)/M}$ | $M_\odot$/yr | 无（权重与 $n_{\rm ion}$ 不同，独立积分） |
| 积分 | $\varepsilon_X$（`USE_METALLICITY`） | $\dfrac{\bar\rho_b}{\bar\rho_m t_\star}\,M\,f_\star(M)\,e^{-M_{\rm turn,acg}(z)/M}\,\Lambda\!\left[Z(M)\right]$ | erg/s | 无（自带完整的 $\Lambda$，不读 SFRD 的值） |
| 派生 | $\varepsilon_X$（无金属性） | — | erg/s | 在 $\dot\rho_\star$ 之后：$\varepsilon_X=\dot\rho_\star\Lambda_0$ |
| 积分 | $n_{\rm halo}$ | $1$ | — | 无 |
| 积分 | $\rho_{\rm halo}$ | $M$ | $M_\odot$ | 无 |
| 派生 | $\rho_\star$ | — | $M_\odot\,{\rm Mpc^{-3}}$ | 在 $\dot\rho_\star$ 之后：$\rho_\star=\dot\rho_\star t_\star$ |

**$t_\star$ 是 `sfr_timescale`，不是参数 `t_STAR`：**

$$t_\star=t_H(z)\times\texttt{t\_STAR}$$

其中 $N_\gamma$ 取 `POP2_ION`，$f_\star=f_{\star,10}(M/10^{10})^{\alpha_\star}$，$f_{\rm esc}$ 封顶 1。

**$\Lambda\equiv L_X/{\rm SFR}$ 是一个整体函数（$Z$ 的双幂律），不是"$L_X$ 除以 $\rm SFR$"两个因子：**

$$\Lambda(Z)=\Lambda_0\left[1+\left(\frac{Z}{0.05}\right)^{0.64}\right]^{-1}$$

低 $Z$ 端为平台、高 $Z$ 端指数 $-0.64$（`lx_on_sfr_doublePL`）。**代码里就是 `sfr * lx_over_sfr`，`lx_over_sfr` 已经是完整的 $\Lambda$。**

$Z$ 本身由 $Z\!\left[M_\star(M),\,{\rm sfr}(M);\,z\right]$ 给出（`get_halo_metallicity`），所以 $\Lambda$ 通过 $Z$ **间接依赖 $M$，必须留在积分号内**。

**只有 `USE_METALLICITY` 关闭时**，`get_lx_on_sfr` 直接短路返回 $\Lambda_0$，与 $M$ 无关，才能提到积分号外，退化为 $\dot\rho_\star\Lambda_0$。

**量纲核对（以 $n_{\rm ion}$ 为例）：** $[{\rm Mpc^{-3}}]\cdot[{\rm Mpc^{3}}]=1$，即"每重子光子数" ✓

**三个发光量的差别只在尾因子：**

$$\frac{q_{\rm SFR}}{q_{\rm ion}}=\frac{\bar\rho_b}{N_\gamma f_{\rm esc}\,t_\star},
\qquad
\frac{q_X}{q_{\rm SFR}}=\Lambda\!\left[Z(M)\right]$$

$\bar\rho_m$ 在比值里完全约掉——它本来只是把"每体积"换成"每质量"。

**注意第二个比值不是常数**：只要 `USE_METALLICITY` 打开，$\Lambda$ 就随 $M$ 变（经 $Z$），不能把它当成"乘一个系数"。

#### 2.1.1 MCG 支：把三行展开

MCG 有自己的被积函数（`nion_fraction_mcg` / `sfrd_conditional_mcg` / `xray_emissivity_conditional_mcg`），逐项写开：

| 类型 | 场 | $q_Q^{\rm MCG}(M;z)$ | 量纲 |
| :-- | :-- | :-- | :-- |
| 积分 | $n_{\rm ion}$ | $\dfrac{N_{\gamma,3}}{\bar\rho_m}\,M\,f_\star^{\rm mcg}(M)\,f_{\rm esc}^{\rm mcg}(M)\,e^{-M_{\rm turn,mcg}(z)/M}\,e^{-M/M_{\rm acg}}$ | Mpc³ |
| 积分 | $\dot\rho_\star$ | $\dfrac{\bar\rho_b}{\bar\rho_m t_\star}\,M\,f_\star^{\rm mcg}(M)\,e^{-M_{\rm turn,mcg}(z)/M}\,e^{-M/M_{\rm acg}}$ | $M_\odot$/yr |
| 积分 | $\varepsilon_X$ | 上一行 $\times\,\Lambda\!\left[Z(M)\right]$ | erg/s |

其中两个效率都换到 $10^{7}M_\odot$ 的 pivot：

$$f_\star^{\rm mcg}(M)=F_{\star7}\left(\frac{M}{10^{7}M_\odot}\right)^{\alpha_{\star,\rm mcg}},
\qquad
f_{\rm esc}^{\rm mcg}(M)=F_{\rm esc7}\left(\frac{M}{10^{7}M_\odot}\right)^{\alpha_{\rm esc}}$$

（$f_{\rm esc}$ 仍封顶 1；$N_{\gamma,3}=$ `POP3_ION`，$M_{\rm acg}=$ `atomic_cooling_threshold`。）

**与 ACG 表逐项对照**

| 项 | ACG | MCG |
| :--- | :--- | :--- |
| 低质量端截断 | $e^{-M_{\rm turn,acg}/M}$ | $e^{-M_{\rm turn,mcg}/M}$（LW + $v_{\rm cb}$ + 反馈） |
| 高质量端截断 | **无** | $e^{-M/M_{\rm acg}}$ |
| pivot | $10^{10}M_\odot$ | $10^{7}M_\odot$ |
| 光子产额 | `POP2_ION` | `POP3_ION` |

**为什么多一个高质量端**：mini-halo 的定义就是"靠 H₂ 冷却、质量低于原子冷却阈值"。$M>M_{\rm acg}$ 的晕归 ACG 那一支，这里必须截掉，否则同一个晕会被两支各算一次。

**整支置零的条件**（`hmf.c:1355-1359`，三个 `*_mcg` 函数开头都有）：

```c
if (mturn_acg > sc->atomic_cooling_threshold * 1.001) return 0.;
```

这**不是**被积函数推出来的——MCG 核里没有 $M_{\rm turn,acg}$。它是外层建模假设：反馈把 ACG 阈值抬过原子冷却质量时，认为 mini-halo 通道整体关闭。

### 2.2 质量无关模型（`CONST_ION_EFF`）

| 类型 | 场 | 权重 | 结果 | 约束 |
| :-- | :-- | :-- | :-- | :-- |
| 解析 | $n_{\rm ion}$ | $\dfrac{\zeta M}{\bar\rho_m}$，$\zeta=$ `HII_EFF_FACTOR` | $\zeta f_{\rm coll}$ | 无 |
| 解析 | $\dot\rho_\star$ | 用 $df_{\rm coll}/dz$，不走质量积分 | $\bar\rho_b f_{\star,10}\dfrac{df_{\rm coll}}{dt}$ | 无（只要 $f_{\rm coll}$ 的导数，不读 $n_{\rm ion}$） |
| 积分 | $\varepsilon_X$（`USE_METALLICITY`） | **与质量依赖模型同一个核**：$\dfrac{\bar\rho_b}{\bar\rho_m t_\star}M f_\star(M)e^{-M_{\rm turn}/M}\Lambda[Z(M)]$ | — | 无（**仍走积分**，$\Lambda$ 与 $f_\star$ 都随 $M$ 变） |
| 派生 | $\varepsilon_X$（无金属性） | — | $\dot\rho_\star\Lambda_0$ | 在 $\dot\rho_\star$ 之后 |
| 积分 | $n_{\rm halo}$ | $1$ | $\displaystyle\int_{\ln M_{\min}}^{\ln M_{\max}}\frac{dn}{d\ln M}\,d\ln M=\bar\rho_m\!\int_{\ln M_{\min}}^{\ln M_{\max}}\frac{dN}{d\ln M}\,d\ln M$ | 无 |
| 积分 | $\rho_{\rm halo}$ | $M$ | $\bar\rho_m f_{\rm coll}$ | 无 |
| 派生 | $\rho_\star$ | — | $n_{\rm ion}\,\bar\rho_b f_{\star,10}/\zeta$ | 在 $n_{\rm ion}$ 之后 |

**$n_{\rm ion}$ 能化简，是因为 $q\propto M$**：$\displaystyle\int M\frac{dn}{d\ln M}d\ln M=\bar\rho_m f_{\rm coll}$，正好抵消 $q$ 里的 $1/\bar\rho_m$，只剩纯份额 $f_{\rm coll}$。**$q$ 若写成"常数"就无法解释这一步。**

**SFRD 换公式，是因为常数模型定义的是塌缩*速率*：** 恒星存量 $\propto f_{\rm coll}$，恒星的产率 $\propto df_{\rm coll}/dt$。因此不再走质量积分，直接用 $df_{\rm coll}/dt$；代码里 `sfr_timescale` 此时取 `dtdz`，把 $d/dz$ 换成 $d/dt$。

**$\varepsilon_X$ 不随模型简化**：核里的 $f_\star(M)$ 和 $\Lambda[Z(M)]$ 都不是常数，而 `CONST_ION_EFF` 只是把 $n_{\rm ion}$ 的 $f_\star f_{\rm esc}$ 换成 $\zeta$，**并没有关掉 X 射线核的幂律**（`xray_fraction_doublePL_acg` 仍用 `f_star_norm`）。所以开启 `USE_METALLICITY` 时，X 射线在两种源模型下走**完全相同**的积分。

### 2.3 塌缩比例 $f_{\rm coll}$

所有积分里唯一严格"质量加权"的量，定义为

$$
f_{\rm coll}(\mathbf x,z;\ln M_{\min})
=\frac{1}{\bar\rho_m}\int_{\ln M_{\min}}^{\ln M_{\max}}
M\,\frac{dn}{d\ln M}\Big|_{\delta(\mathbf x)}\,d\ln M
=\int_{\ln M_{\min}}^{\ln M_{\max}}
M\,\frac{dN}{d\ln M}\,d\ln M
$$

**无量纲**：$[M_\odot]\cdot[M_\odot^{-1}]=1$。

**代码正是第二个式子**：`fcoll_unconditional` 用 `u_fcoll_integrand = M × u_mf_integrand` 积分，**最后不再乘 `RHOcrit*OMm`**——这个因子已经在 $dN=dn/\bar\rho_m$ 里约掉了。条件版本同理（`fcoll_conditional_eps`），只是把 UMF 换成 CMF。

**它的时间导数才是常数模型的 SFRD 核：**

$$
\frac{df_{\rm coll}}{dt}=\frac{df_{\rm coll}}{dz}\frac{dz}{dt},
\qquad
\text{代码：}\ \texttt{dfcoll\_dz\_unconditional}\times\frac{1}{\texttt{dtdz}}
$$

**上限在这里必须足够大**：$M_{\max}=10^{16}$ 时积分收敛；若把上限截到 `SAMPLER_MIN_MASS`，$f_{\rm coll}$ 只统计到该质量，本就不再是"总塌缩比例"。

### 2.4 UMF（$\delta=0$）与 CMF 的对照

上面的表全部按 $\left.dn/d\ln M\right|_{\delta}$ 写。**另有一套完全镜像的积分，把 CMF 换成 UMF（$\delta=0$，即宇宙平均）**：

$$
Q_{\rm UMF}(z)=\int_{\ln M_{\min}}^{\ln M_{\max}}
\frac{dN}{d\ln M}\Big|_{\delta=0}q_Q(M;z)\,d\ln M
$$

**权重 $q_Q$ 一个字都不改，只换质量函数。**

#### 2.4.1 核的镜像（6 对）

| 权重 | UMF 版 | CMF 版 |
| :-- | :-- | :-- |
| $1$ | `u_mf_integrand` | `c_mf_integrand` |
| $M$ | `u_fcoll_integrand` | `c_fcoll_integrand` |
| `nion_fraction_acg` | `u_nion_integrand_acg` | `c_nion_integrand_acg` |
| `nion_fraction_mcg` | `u_nion_integrand_mcg` | `c_nion_integrand_mcg` |
| `xray_fraction_doublePL_acg` | `u_xray_integrand_acg` | `c_xray_integrand_acg` |
| `xray_fraction_doublePL_mcg` | `u_xray_integrand_mcg` | `c_xray_integrand_mcg` |

实现上就是"**同一权重 × 两个 MF**"：

```c
u_nion_integrand_acg = nion_fraction_acg(M) * u_mf_integrand
c_nion_integrand_acg = nion_fraction_acg(M) * c_mf_integrand
```

改权重只改一处，改 HMF 也只改一处，四种交叉组合自动成立。

#### 2.4.2 覆盖的场与是否乘 $\bar\rho_m$

| 场 | UMF 入口 | 被积核 | 末尾乘 $\bar\rho_m$ |
| :-- | :-- | :-- | :-- |
| $n_{\rm halo}$ | `nhalo_unconditional` | `u_mf_integrand` | **是**，得到 Mpc⁻³ |
| $f_{\rm coll}$ | `fcoll_unconditional` | `u_fcoll_integrand` | **否**，已在 $dN$ 里约掉 |
| $n_{\rm ion}$ | `nion_unconditional_{acg,mcg}` | `u_nion_integrand_*` | **是** |
| $\dot\rho_\star$ | `sfrd_unconditional_{acg,mcg}` | **复用** `u_nion_integrand_*`，$f_{\rm esc}\to1$ | **是**，另乘 $\bar\rho_b/\bar\rho_m$ |
| $\varepsilon_X$ | `xray_unconditional_{acg,mcg}` | `u_xray_integrand_*` | **是** |
| $\rho_\star$ | `stellar_mass_density_unconditional_*` | 派生 $\dot\rho_\star t_\star$ | — |

**只有 $f_{\rm coll}$ 不乘 $\bar\rho_m$**——它本来就是无量纲的质量份额。

#### 2.4.3 CMF 的完整形式（EPS / ST / Delos）

| | UMF | CMF |
| :-- | :-- | :-- |
| 屏障变量 | $\delta_c/D(z)$ | $(\delta_c-\delta)/D(z)$ |
| 方差分母 | $S_1^2=\sigma^2(M)$ | $S_1^2-S_2^2=\sigma^2(M)-\sigma^2(M_{\rm cell})$ |
| 自变量 | 只有 $\ln M$ | $\ln M$ 与 $\delta(\mathbf x)$ |
| $z$ 的进入方式 | $\sigma(M,z)=\sigma_0(M)D(z)$ | 同上，且 $\delta$ 也除以 $D(z)$ |
| 积分方法 | `IntegratedNdM(..., method=0)` → GSL QAG | 由调用方传入 `method`（0 = QAG，1 = Gauss-Legendre） |
| 可用 HMF | PS / ST / Watson / Reed07 / Yung24 | **仅 PS / ST / Delos**，其余强制退回 EPS |

**通用骨架**（三种实现共用）：

$$
\left.\frac{dN}{d\ln M}\right|_{\delta}
=\left|\frac{dS_1^2}{d\ln M}\right|\cdot\mathcal{G}\!\left(\nu_{\rm cond}\right),
\qquad
\nu_{\rm cond}=\frac{\delta_c-\delta}{D(z)\sqrt{S_1^2-S_2^2}}
$$

**（a）EPS / 球屏障**（`dNdM_conditional_EPS`，`hmf.c:316-329`）

$$
\left.\frac{dN}{d\ln M}\right|^{\rm EPS}_{\delta}
=\frac{-\tilde\delta}{\sqrt{2\pi}}\left|\frac{dS_1^2}{d\ln M}\right|
\left(S_1^2-S_2^2\right)^{-3/2}
\exp\!\left(-\frac{\tilde\delta^2}{2\left(S_1^2-S_2^2\right)}\right),
\qquad \tilde\delta=\frac{\delta_c-\delta}{D}
$$

```c
/* hmf.c:323-328 */
sigdiff_inv = sigma1 == sigma_cond ? 1e6 : 1 / (sigma1*sigma1 - sigma_cond*sigma_cond);
del = (physconst.delta_c_sph - delta_cond) / growthf;
return -del * dsigmasqdm * pow(sigdiff_inv, 1.5) * exp(-del*del*0.5*sigdiff_inv) / sqrt(2.*M_PI);
```

**（b）ST / 移动屏障**（`dNdM_conditional_ST`，`hmf.c:269-284`）

屏障取 Jenkins 形式，用 6 阶泰勒把它从 $S_1$ 展开到 $S_2$（`st_taylor_factor`，`hmf.c:233-266`）：

$$
B(S)=\sqrt{a}\,\delta\left[1+\beta\left(\frac{a\delta^2}{S}\right)^{-\alpha}\right],
\qquad a={\tt JENKINS\_a},\ \beta={\tt JENKINS\_b},\ \alpha={\tt JENKINS\_c}
$$

$$
\left.\frac{dN}{d\ln M}\right|^{\rm ST}_{\delta}
=\frac{-\left(B-\tilde\delta\right)}{\sqrt{2\pi}}\left|\frac{dS_1^2}{d\ln M}\right|
\left(S_1^2-S_2^2\right)^{-3/2}
\exp\!\left(-\frac{\left(B-\tilde\delta\right)^2}{2\left(S_1^2-S_2^2\right)}\right)
$$

```c
/* hmf.c:271-282 */
double delta_0 = delta_cond / growthf;
factor = st_taylor_factor(sigma1, sigma_cond, growthf, &Barrier) - delta_0;
result = -dsigmasqdm * factor * pow(sigdiff_inv, 1.5)
         * exp(-(Barrier - delta_0)*(Barrier - delta_0)*0.5*sigdiff_inv) / sqrt(2.*M_PI);
```

$B$ 里已经含 $1/D$（`del = delta_c_sph / growthf`），外面只再减 $\delta/D$。

**（c）Delos 2025 随机游走拟合**（`dNdlnM_conditional_Delos`，`hmf.c:208-228`）

$$
\mathcal G(\nu)=c_\nu\,\nu^{\,i_\nu}\,e^{-\,e_\nu\nu^2},
\qquad c_\nu=0.519,\quad i_\nu=0.582,\quad e_\nu=0.469
$$

$$
\nu=\frac{\delta_{c,\rm delos}-\delta}{D\sqrt{S_1^2-S_2^2}}
$$

```c
/* hmf.c:221-224 —— 三个系数硬编码 */
nu = (physconst.delta_c_delos - delta_cond) * sqrt(sigdiff_inv) / growthf;
dfdnu = 0.519 * pow(nu, 0.582) * exp(-0.469 * nu * nu);
dfdM = dfdnu * fabs(dsigmadm) * sigdiff_inv;
```

**选择规则**：`conditional_hmf` 只认 PS / ST / Delos，其余一律退回 EPS（`hmf.c:529-531`）。

**符号定义**（三种形式共用）：

| 符号 | 含义 | 取值 |
| :-- | :-- | :-- |
| $S_1^2$ | 子晕质量尺度的方差 | $\sigma_0^2(M)$（z=0） |
| $S_2^2$ | 条件区域（格子）的方差 | $\sigma_0^2(M_{\rm cell})$ |
| $\delta$ | 条件区域线性过密度 | 目标红移处的值 |
| $D(z)$ | 增长因子 | `dicke(z)` |
| $\delta_c$ | 塌缩阈值 | PS 用 `delta_c_sph`；Delos 用 `delta_c_delos` |

UMF 形式上等于 CMF 取 $\delta=0,\;S_2=0$，但**不能真的这样退化**，原因见 §2.4.4。

#### 2.4.4 关键陷阱：$\text{CMF}(\delta=0)\neq\text{UMF}$

**即使令 $\delta=0$，CMF 仍带着 $S_2^2$（格自身质量尺度的方差）**：

$$
\left.\frac{dN}{d\ln M}\right|_{\delta=0}
\quad\text{与}\quad
\frac{dN}{d\ln M}\Big|_{\rm uncond}
\quad\text{只在 } S_2\to 0 \text{ 时相等}
$$

$S_2^2>0$ 使分母 $S_1^2-S_2^2$ 变小，$\left(S_1^2-S_2^2\right)^{-3/2}$ 变大——**CMF($\delta=0$) 系统性地高于 UMF**。

**因此 UMF 无法由 CMF 退化得到，必须独立实现**，这也是 6 对核必须成对存在的原因。

#### 2.4.5 UMF 的用途

| 用途 | 位置 |
| :-- | :-- |
| `mean_fix` 的解析期望值 | `get_uhmf_averages` → `mean_fix_emissivities` |
| 全局平均量（观测可比） | `nion_unconditional_*`、`sfrd_unconditional_*` |
| 诊断对照 | `LOG_DEBUG("Expected ... from box ...")` |

`mean_fix` 的算法正是"UMF vs 实测"的比值：

```c
emissivity_fields->n_ion[idx] *= averages_global.n_ion / averages_emissivity_fields.n_ion;
```

**分子是 UMF 积分，分母是 CMF 撒点后的箱内平均。两者的差就是全部误差的总和（有限箱、有限分辨率、插值、CIC 重叠）。**

#### 2.4.6 两处不对称

- **$\dot\rho_\star$ 没有独立的 UMF 核**：`sfrd_unconditional_acg` 复用 `u_nion_integrand_acg`，只把 `fesc_10 / alpha_esc / Mlim_Fesc` 置 1/0。因为 $q_{\rm SFR}/q_{\rm ion}$ 与 $M$ 无关（见式 3.1），不需要新核。
- **$f_{\rm coll}$ 有解析快路径**：`fcoll_unconditional_eps` 直接用 $\mathrm{erfc}\!\left[\tilde\delta/(\sqrt2\sigma)\right]$，仅在 EPS 下成立；通用 HMF 仍走数值积分。

### 2.5 散射的归一化（`HALO_SCALING_RELATIONS_MEDIAN`）

物理关系带对数正态散射时，**中位数与均值差 $e^{\sigma^2/2}$**：

$$\ln X\sim N(\mu_s,\sigma^2)\quad\Longrightarrow\quad
{\rm median}=e^{\mu_s},\qquad {\rm mean}=e^{\mu_s+\sigma^2/2}$$

参数 `F_STAR10_ACG` 等若被解释为**中位数**，则解析积分（不含随机散射）必须乘上这个因子才能对上均值。

#### 2.5.1 三条关系、四个变量：全部乘

代码入口 `mimic_scatter_in_consts`（`scaling_relations.c:193-222`），**只改归一化，不改幂律指数**：

| 参数 | 变量 | 因子 | 行 |
| :-- | :-- | :-- | :-- |
| `SIGMA_STAR` | `fstar_10_acg` | $\times e^{\sigma_\star^2/2}$ | 199 |
| `SIGMA_STAR` | `fstar_7_mcg` | $\times e^{\sigma_\star^2/2}$ | 200 |
| `SIGMA_LX` | `lx_over_sfr_acg` | $\times e^{\sigma_X^2/2}$ | 201 |
| `SIGMA_LX` | `lx_over_sfr_mcg` | $\times e^{\sigma_X^2/2}$ | 202 |
| `SIGMA_SFR_LIM` | `sfr_timescale` | $\div e^{\sigma_{\rm sfr}^2/2}$ | 209 |

**ACG 与 MCG 各自一份，共四个归一化变量 + 一个时标。** $t_\star$ 是除，因为它出现在 SFR 的分母上（$\dot\rho_\star=M_\star/t_\star$）。

展开后：

$$f_\star(M)=f_{\star,10}\,e^{\sigma_\star^2/2}\left(\frac{M}{10^{10}}\right)^{\alpha_\star},
\qquad
\Lambda(Z)=\frac{\Lambda_0\,e^{\sigma_X^2/2}}{1+(Z/0.05)^{0.64}},
\qquad
t_\star=\frac{t_H\,\texttt{t\_STAR}}{e^{\sigma_{\rm sfr}^2/2}}$$

**指数 $\alpha_\star$、$Z$ 的 $-0.64$ 完全不受 $\sigma$ 影响。**

#### 2.5.2 连带动作：截断质量必须重算

归一化抬高后，$f_\star(M)=1$ 的位置左移，因此 `Mlim_Fstar` 重算：

```c
ev_consts.Mlim_Fstar_acg = Mass_limit_bisection(M_MIN_INTEGRAL, M_MAX_INTEGRAL,
                                                ev_consts.alpha_star_acg, ev_consts.fstar_10_acg);
```

`Mass_limit_bisection` 解的是 `norm × (M/1e10)^α = 1`。`fesc` 无散射参数，故 `Mlim_Fesc` 不动。

#### 2.5.3 采样路径与服务路径的对应

| 场 | 采样路径（有 rng） | 解析积分路径（无 rng） |
| :-- | :-- | :-- |
| $f_\star$ | `stoc_adjustment_term = σ²/2`（-369） | 归一化 $\times e^{\sigma^2/2}$ |
| SFR | `stoc_adjustment_term = σ²/2`（-453） | 时标 $\div e^{\sigma^2/2}$ |
| $L_X$ | `stoc_adjustment_term = σ²/2`（-518） | 归一化 $\times e^{\sigma^2/2}$ |

两列在**均值**口径上严格相等，所以切换 `HALO_SCALING_RELATIONS_MEDIAN` 不会在两条路径之间引入偏差。

#### 2.5.4 唯一缺口：`SIGMA_SFR_INDEX`

采样侧 σ 随 $M_\star$ 变化：

$$\sigma_{\rm sfr}(M_\star)=\max\!\left[\texttt{SIGMA\_SFR\_INDEX}\cdot\log_{10}\frac{M_\star}{10^{10}}+\texttt{SIGMA\_SFR\_LIM},\ \texttt{SIGMA\_SFR\_LIM}\right]$$

**服务侧只用了 `SIGMA_SFR_LIM` 这一个常数**，`SIGMA_SFR_INDEX` 从未出现。代码自己标注为已知近似：

```c
// This is a lower-limit on the effect of scatter in SSFR
//  since the scatter depends on stellar mass. To fully apply the limit we would need
//  a new HMF integrand. Explicit Monte-Carlo Integration over the property PDFS might also work.
// TODO: Something better than this
```

原因是 $\sigma_{\rm sfr}$ 依赖 $M_\star$，而 $M_\star$ 又依赖 $f_\star$，无法写成常数因子，只能改进被积函数。

#### 2.5.5 命名对照（易错）

| Python 参数 | `ScalingConstants` 字段 |
| :-- | :-- |
| `SIGMA_STAR` | `sigma_star` |
| `SIGMA_SFR_LIM` | `sigma_sfr_lim` |
| `SIGMA_SFR_INDEX` | `sigma_sfr_idx` |
| `SIGMA_LX` | **`sigma_xray`** ← 名字不同 |

```c
consts->sigma_xray = astro_params_global->SIGMA_LX;
```

**`SIGMA_LX` 映射到 `sigma_xray`**，按字面搜 `sigma_lx` 是搜不到的。

---

## 3 积分之间的关系

### 3.1 一次核，多套权重

所有积分共用**同一个 CMF**（同一 $\delta$、同一 $M_{\min}$、同一 $M_{\max}$、同一 `HMF`），差别只在权重。质量依赖模型下三个发光量共用同一个形状核：

$$M\,f_\star(M)\,e^{-M_{\rm turn}(z)/M}$$

| 量 | 在该核上额外乘 | 代码 |
| :-- | :-- | :-- |
| $n_{\rm ion}$ | $N_\gamma f_{\rm esc}(M)$ | `nion_fraction_acg` |
| SFRD | 无 | `evolve_scaling_constants_sfr` 把 $f_{\rm esc}$ 置 1 后复用 `nion_unconditional_acg_integral` |
| $\varepsilon_X$ | $\Lambda[Z(M)]$ | `xray_fraction_doublePL_acg` |

**SFRD 不是独立积分**，它是 $n_{\rm ion}$ 积分关掉逃逸后的结果：`sfrd_unconditional_acg` 内调用 `evolve_scaling_constants_sfr(sc)`，把 `fesc_10`、`alpha_esc`、`Mlim_Fesc` 全部置 1/0，再走同一个 `nion_..._integral`，最后前因子换成 $\bar\rho_b f_{\star,10}/t_\star$。

**X 射线复用同一个形状核，再乘 $\Lambda[Z(M)]$。** $\Lambda$ 是 $Z$ 的双幂律，而 $Z$ 由 $M_\star(M)$ 与 ${\rm sfr}(M)$ 决定，所以 $\Lambda$ 随 $M$ 变，**不能提到积分号外**；只有 `USE_METALLICITY` 关闭时 `get_lx_on_sfr` 才短路返回常数 $\Lambda_0$，退化为 $\dot\rho_\star\Lambda_0$。

### 3.2 常数模型下的闭式关系

$$n_{\rm ion}=\zeta f_{\rm coll},\qquad
\dot\rho_\star=\bar\rho_b f_{\star,10}\frac{df_{\rm coll}}{dt}$$

**这两者的 $z$ 依赖全部经由 $f_{\rm coll}$ 或其导数**，不再各自积分。

$$\varepsilon_X=
\begin{cases}
\dot\rho_\star\,\Lambda_0 & \text{无金属性}\\[6pt]
\text{质量积分}\ \ \dfrac{\bar\rho_b}{\bar\rho_m t_\star}\displaystyle\int_{\ln M_{\min}}^{\ln M_{\max}} M f_\star e^{-M_{\rm turn}/M}\Lambda[Z(M)]\frac{dn}{d\ln M}\,d\ln M & \text{开金属性}
\end{cases}$$

### 3.3 派生量（不独立积分）

| 派生量 | 公式 | 上游 |
| :-- | :-- | :-- |
| $\rho_\star$（质量依赖） | $\dot\rho_\star\,t_\star$ | SFRD |
| $\rho_\star$（常数模型） | $n_{\rm ion}\,\bar\rho_b f_{\star,10}/\zeta$ | $n_{\rm ion}$ |
| `fesc_weighted_sfrd` | $n_{\rm ion}\bar\rho_b/t_\star$（代码原样；单晕采样为 $N_\gamma f_{\rm esc}{\rm SFR}$） | $n_{\rm ion}$（**是 $f_{\rm esc}$ 加权的电离光子产生率密度，不是 SFRD**） |

### 3.4 与 $f_{\rm coll}$ 的关系一览

| 量 | 关系 |
| :-- | :-- |
| $\rho_{\rm halo}$ | $=\bar\rho_m f_{\rm coll}$，**严格** |
| $n_{\rm ion}$（常数模型） | $=\zeta f_{\rm coll}$，**严格** |
| SFRD | $\propto df_{\rm coll}/dt$，严格 |
| $\varepsilon_X$（无金属性） | $\propto df_{\rm coll}/dt$ |
| $\varepsilon_X$（金属性） | 质量积分，**不能写成 $f_{\rm coll}$ 的倍数** |
| $n_{\rm ion}$（质量依赖） | 仅当 $f_\star,f_{\rm esc}$ 为常数且 $M_{\rm turn}\to0$ 时 $\propto f_{\rm coll}$，**默认不成立** |
| $n_{\rm halo}$ | **不能用 $f_{\rm coll}$ 表示**：$q=1$ 对 $\dfrac{dn}{d\ln M}d\ln M$ 积分得数密度，与质量加权无关 |

**最后一行是最容易出错的地方**：$n_{\rm halo}$ 需要 $\displaystyle\int\frac{dn}{d\ln M}d\ln M$，$f_{\rm coll}$ 给的是 $\displaystyle\int M\frac{dn}{d\ln M}d\ln M$，两者无法互相换算，除非已知完整的质量谱形状。

---

## 4 `prepare_box_for_filtering`：两条路径分别准备了什么

### 4.1 函数本身的统一操作

对任一实空间场 $X(\mathbf x)$，函数做的事是

$$
\widetilde X(\mathbf k)=\frac{1}{N_{\rm pix}}\,
\mathrm{FFT}\!\left[
\operatorname{clip}\!\left(a\,X(\mathbf x),\,X_{\min},\,X_{\max}\right)
\right],
\qquad
\operatorname{clip}(v,l,u)=\max\bigl(\min(v,u),\,l\bigr)
$$

| 参数 | 含义 |
| :-- | :-- |
| $a$ | `const_factor`，进入滤波前的整体缩放（只对 $\delta$ 为 `photoncons_adjustment_factor`，其余为 $1$） |
| $X_{\min},X_{\max}$ | 物理下限/上限（保底裁剪） |
| $1/N_{\rm pix}$ | `dft_r2c_cube` 不做归一化，须手动补上以匹配后面的 `dft_c2r_cube` |

**顺序不可交换**：代码是先乘 $a$、再 clip、再 FFT、最后除 $N_{\rm pix}$：

```c
curr_cell = input_box[index] * const_factor;
*((float *)output_c_box + index_f) = fmax(fmin(curr_cell, limit_max), limit_min);
dft_r2c_cube(...);
for (ct...) output_c_box[ct] /= (float)HII_TOT_NUM_PIXELS;
```

得到的 $\widetilde X(\mathbf k)$ 只是**备料**，真正滤波发生在半径循环：

$$
\langle X\rangle_R(\mathbf x)
=\mathrm{IFFT}\!\left[W_R(k)\,\widetilde X(\mathbf k)\right],
\qquad
\widetilde X_R(\mathbf k)=W_R(k)\,\widetilde X(\mathbf k)
$$

$W_R$ 由 `HII_FILTER` 决定（`filtering.c:19-33`），记 $x\equiv kR$：

$$
W_R^{\rm tophat}(k)=
\begin{cases}
1-\dfrac{x^2}{10}, & x<10^{-4}\\[6pt]
3x^{-3}\bigl(\sin x-x\cos x\bigr), & x\ge 10^{-4}
\end{cases}
$$

$$
W_R^{\rm sharp\text{-}k}(k)=\Theta\!\left(1-0.413566994\,x\right)
$$

$$
W_R^{\rm gaussian}(k)=\exp\!\left(-\frac{0.643^2 x^2}{2}\right)
$$

**`0.413566994` 与 $0.643$ 的关系**：前者是 $(9\pi/2)^{-1/3}$，把 sharp-k 的截断半径与实空间顶帽的等体积半径对齐（`filtering.c:28` 注释原文）；后者是它的平方根，$0.643^2=0.413566994$，让 gaussian 核在 $kR\sim1$ 处衰减到同一尺度。gaussian 分支传进函数的实参是 $k^2R^2$（`filtering.c:383`），所以形参名是 `kR_squared`，与另外两种核的 $kR$ 量纲不同。

滤波后的场再按格使用，判据里出现的每个量都是 $\langle X\rangle_R$，**不是局部瞬时值**。

### 4.2 拉格朗日路径：准备“已经算好的源场”

**原因**：源项完全由 `EmissivityFields` 提供，不需要在电离盒子里再碰 CMF。这里唯一要做的是把 EF 场送进 $k$ 空间，供后面按半径球平均。

| 输入场 | 来源 | $a$ | 裁剪 | 为什么需要 |
| :-- | :-- | :--: | :-- | :-- |
| $\delta$ | `perturbed_field->density` | `photoncons_adjustment_factor` | $[-1,10^6]$ | 吸收体密度；比例因子补偿光子不守恒的红移修正 |
| $n_{\rm ion}$ | `emissivity_fields->n_ion` → `stars_unfiltered` | $1$ | $[0,10^{20}]$ | **唯一的光子来源**，每个 R 都要球平均 |
| `fesc_weighted_sfrd` | `fesc_weighted_sfrd` → `sfr_unfiltered` | $1$ | $[0,10^{20}]$ | 算 $\Gamma_{12}$（复合模型需要）。**此场不是独立积分**：解析路径在 `map_mass.c:380-382` 直接写 `n_ion[i] × ρ̄_b/t★`；采样晕路径在 `EmissivityFields.c:74-75` 写单晕 `Nγ·fesc·SFR`，再由 `map_mass.c:489-490` CIC 撒点 |
| $x_e$ | `spin_temp->xray_ionised_fraction` | $1$ | $[0,1]$ | X 射线预电离，判据里要扣除；**仅 `USE_TS_FLUCT=True` 时准备并滤波**（`IonisationBox.c:1510-1512`） |
| $N_{\rm rec}$ | `prev_ionbox->cumulative_recombinations` | $1$ | $[0,10^{20}]$ | 上一红移累积复合数；**仅 `filter_recombinations=True`（`RECOMB_MODEL≠none` 且 `CELL_RECOMB=False`）时准备并滤波**（`IonisationBox.c:1515-1517`） |

对应的五个变换（$a_\delta\equiv$ `photoncons_adjustment_factor`）：

$$
\tilde\delta(\mathbf k)=\frac{1}{N_{\rm pix}}\mathrm{FFT}\bigl[\operatorname{clip}(a_\delta\,\delta;\,-1,10^6)\bigr]
$$

$$
\tilde n_{\rm ion}(\mathbf k)=\frac{1}{N_{\rm pix}}\mathrm{FFT}\bigl[\operatorname{clip}(n_{\rm ion};\,0,10^{20})\bigr]
$$

$$
\widetilde{\mathcal F}(\mathbf k)=\frac{1}{N_{\rm pix}}\mathrm{FFT}\bigl[\operatorname{clip}(\mathcal F;\,0,10^{20})\bigr],
\qquad \mathcal F\equiv\texttt{fesc\_weighted\_sfrd}
$$

$$
\tilde x_e(\mathbf k)=\frac{1}{N_{\rm pix}}\mathrm{FFT}\bigl[\operatorname{clip}(x_e;\,0,1)\bigr],
\qquad
\tilde N_{\rm rec}(\mathbf k)=\frac{1}{N_{\rm pix}}\mathrm{FFT}\bigl[\operatorname{clip}(N_{\rm rec};\,0,10^{20})\bigr]
$$

**裁剪下限 $-1$ 的物理含义**：$\delta<-1$ 无意义（负密度），只在插值或 CIC 造成的数值噪声中出现。

**为什么由 $n_{\rm ion}$ 派生而不直接用 `sfrd`**：三个量共用同一个 CMF 积分核，只差前置因子：

$$
n_{\rm ion}=\frac{1}{\bar\rho_b}\int M\,f_\star f_{\rm esc}N_\gamma\,\frac{dn}{d\ln M}d\ln M
$$

$$
\mathcal F\equiv\texttt{fesc\_weighted\_sfrd}=\int\frac{M}{t_\star}f_\star f_{\rm esc}N_\gamma\,\frac{dn}{d\ln M}d\ln M
$$

$$
\dot\rho_\star=\int\frac{M}{t_\star}f_\star\,\frac{dn}{d\ln M}d\ln M
$$

$t_\star$ 与晕质量无关（`sfr_timescale` 是常数），所以 $1/t_\star$ 可以提到积分外，$\mathcal F=(\bar\rho_b/t_\star)n_{\rm ion}$ 严格成立。但

$$
\frac{\mathcal F}{\dot\rho_\star}
=\frac{\int M f_\star f_{\rm esc}N_\gamma\,dn}{\int M f_\star\,dn}
$$

是 $f_{\rm esc}N_\gamma$ 的 $M f_\star$ 加权平均，**随 $M_{\rm turn}$、CMF 与星族配比变化，不是常数**。`sfrd` 的积分核里 $f_{\rm esc}$ 被 `evolve_scaling_constants_sfr` 显式抹成 1（`scaling_relations.c:140-149`），$N_\gamma$ 也从未出现在其中，事后无法补回；而 POP2 与 POP3 的 $N_\gamma$ 相差 $44021/5000\approx8.8$ 倍，$f_{\rm esc}$ 归一与 $M_{\rm turn}$ 也不同，两族的相对权重逐格变化。

另有两处实现约束：`sfrd_acg`/`sfrd_mcg` 只在 `USE_TS_FLUCT` 时填充（`map_mass.c:322,478`），复合模型与自旋温度无关，不能依赖这两个场存在；随机采样路径的 $n_{\rm ion}$ 与 $\rm SFR$ 按晕独立抽样（`star_rng`/`sfr_rng`），比值逐晕变化，只能逐晕算 `Nγ·fesc·SFR` 再 CIC（`EmissivityFields.c:74-75`）。

**注意此处没有 `M_turn` 网格**：拉格朗日路径用的是 EF 给出的**全局标量**

$$
\overline{\log_{10}M_{\rm turn}}
= \texttt{emissivity\_fields->log10\_mturn\_acg\_ave}
$$

它不随位置、也不随半径变化。

### 4.3 欧拉路径：准备“现算 CMF 所需的辅助场”

**原因**：欧拉路径**不使用** `EmissivityFields.n_ion`。每个半径的源都要由 CMF 在该半径上现算，因此需要预处理的不是 $n_{\rm ion}$，而是决定 CMF 的空间参数。

| 输入场 | 来源 | $a$ | 裁剪 | 为什么需要 |
| :-- | :-- | :--: | :-- | :-- |
| $\delta$ | `perturbed_field->density` | `photoncons_adjustment_factor` | $[-1,10^6]$ | CMF 的条件过密度 |
| $x_e$ | `spin_temp->xray_ionised_fraction` | $1$ | $[0,1]$ | 同左，扣预电离；仅 `USE_TS_FLUCT` 时准备 |
| $N_{\rm rec}$ | `prev_ionbox->cumulative_recombinations` | $1$ | $[0,10^{20}]$ | 同左，复合；仅 `filter_recombinations` 时准备（`CELL_RECOMB=True` 时直接读未滤波的本格值） |
| $\log_{10}M_{\rm turn}^{\rm acg}$ | `calculate_mcrit_boxes` 输出 | — | — | **CMF 核里的抑制尺度** $e^{-M_{\rm turn}/M}$ |
| $\delta_{\rm prev}$ | `previous_perturbed_field->density` | $1$ | $[-1,10^6]$ | MCG 梯形差分需要上一红移的条件值 |
| $\log_{10}M_{\rm turn}^{\rm mcg}$ | `calculate_mcrit_boxes` 输出 | — | — | 同上，MCG 专用 |

**没有 `stars_unfiltered` / `sfr_unfiltered`**：这两个缓冲在欧拉路径中根本不被填充，因为源场会在 `calculate_conditional_nion` 里重新积分出来。

**另外，$\log_{10}M_{\rm turn}$ 不走 `prepare_box_for_filtering`**，而是显式做 r2c 后除以 $N_{\rm pix}$：

```c
dft_r2c_cube(..., log10_mturn_acg_grid_unfiltered);
for (ct = 0; ct < HII_KSPACE_NUM_PIXELS; ct++)
    log10_mturn_acg_grid_unfiltered[ct] /= HII_TOT_NUM_PIXELS;
```

$$
\tilde\ell_{\rm turn}(\mathbf k)=\frac{1}{N_{\rm pix}}\mathrm{FFT}\bigl[\ell_{\rm turn}\bigr],
\qquad \ell_{\rm turn}\equiv\log_{10}M_{\rm turn}(\mathbf x)
$$

**差别是它不裁剪**：$M_{\rm turn}$ 来自反馈公式的 `fmax`，本来就非负且有限。

于是该半径下 CMF 使用的转折质量是**几何平均**：

$$
M_{\rm turn}(\mathbf x;R)=10^{\,\langle \ell_{\rm turn}\rangle_R(\mathbf x)}
=10^{\,\mathrm{IFFT}[W_R\,\tilde\ell_{\rm turn}]}
$$

$\delta_{\rm prev}$ 与 $\ell_{\rm turn}^{\rm mcg}$ 同理：

$$
\tilde\delta_{\rm prev}(\mathbf k)=\frac{1}{N_{\rm pix}}\mathrm{FFT}\bigl[\operatorname{clip}(\delta_{\rm prev};\,-1,10^6)\bigr],
\qquad
\tilde\ell_{\rm turn}^{\rm mcg}(\mathbf k)=\frac{1}{N_{\rm pix}}\mathrm{FFT}\bigl[\ell_{\rm turn}^{\rm mcg}\bigr]
$$

### 4.4 两条路径在判据上的后果

球平均之后，两条路径拿到的是同一个判据骨架（`IonisationBox.c:1125`），差别全在“源”怎么填：

$$
f^{\rm acg}_{\rm fix}\,\tilde n^{\rm acg}_{\rm ion}
+f^{\rm mcg}_{\rm fix}\,\tilde n^{\rm mcg}_{\rm ion}
>
\bigl(1-\langle x_e\rangle_R\bigr)\bigl(1+\mathrm{rec}_R\bigr)
$$

$f_{\rm fix}$ 是 `mean_fix_term_acg/mcg`（`IonisationBox.c:1067,1081`），把条件平均归一到全局 $x_{\rm HII}$。

**拉格朗日：**

$$
\tilde n^{\rm acg}_{\rm ion}=\frac{\langle n_{\rm ion}\rangle_R}{1+\delta_R},
\qquad
\tilde n^{\rm mcg}_{\rm ion}=0
$$

$$
\mathrm{rec}_R=\frac{\langle N_{\rm rec}\rangle_R}{1+\delta_R}
$$

**分母的 $1+\delta_R$ 是必需的**：$n_{\rm ion}$ 的定义是“每**平均**重子的光子数”，而判据比较的是“每**实际**重子”。见 `IonisationBox.c:1073`：

```c
if (consts->lagrangian_source_grids) curr_nion_acg *= 1 / (1 + curr_dens);
```

**MCG 项为 0 是刻意的**：注释写明 “MCGs are already included in the halo model”（`IonisationBox.c:1075`），EF 的 $n_{\rm ion}$ 已经把两种星族加在一起了。

**欧拉：**

$$
\tilde n^{\rm acg}_{\rm ion}
=n^{\rm CMF}_{\rm ion}\bigl(\delta_R,\ \langle\ell_{\rm turn}\rangle_R,\ M_{\min},\ M_{\max}(R),\ \sigma_{\rm cond}\bigr)
$$

$$
\tilde n^{\rm mcg}_{\rm ion}
=n^{\rm CMF,mcg}_{\rm ion}\bigl(\delta_R,\ \langle\ell^{\rm mcg}_{\rm turn}\rangle_R,\ \delta_{\rm prev},\cdots\bigr)
$$

这里 $n^{\rm CMF}_{\rm ion}$ 本身就是按该格 $\delta_R$ 条件化的积分结果，**不再除 $1+\delta_R$**。

**$\mathrm{rec}_R$ 两条路径都要除**（`IonisationBox.c:1099-1103`，不在拉格朗日分支里）：

$$
\mathrm{rec}_R=
\begin{cases}
\dfrac{\langle N_{\rm rec}\rangle_R}{1+\delta_R}, & \texttt{CELL\_RECOMB=False}\\[8pt]
\dfrac{N_{\rm rec}^{\rm cell}}{1+\delta_R}, & \texttt{CELL\_RECOMB=True}
\end{cases}
$$

**$\langle x_e\rangle_R$ 有门控**：只有 `USE_TS_FLUCT` 才读 `xe_filtered`，否则取 0（`IonisationBox.c:1110-1114`）。

$\Gamma_{12}$ 的分歧：

$$
\Gamma_{12}=
\begin{cases}
R\,\Gamma_0\,\dfrac{\langle \mathcal F\rangle_R}{1+\delta_R},
& \mathcal F\equiv\texttt{fesc\_weighted\_sfrd}\\[8pt]
R\,\Gamma_0\,\bigl(f^{\rm acg}_{\rm fix}\langle n_{\rm ion}^{\rm acg}\rangle_R
+f^{\rm mcg}_{\rm fix}\langle n_{\rm ion}^{\rm mcg}\rangle_R\bigr)
\end{cases}
$$

**注意拉格朗日那支用的是 $f_{\rm esc}$ 加权的光子产生率**（`sfr_filtered`），不是 $n_{\rm ion}$；欧拉那支用的是刚算出的条件积分值（`IonisationBox.c:1133-1139`）。

### 4.5 一句话对照

| | 拉格朗日 | 欧拉 |
| :-- | :-- | :-- |
| 准备的是 | **源本身**（$n_{\rm ion}$、`fesc_weighted_sfrd`） | **源的参数**（$\delta$、$M_{\rm turn}$、$\delta_{\rm prev}$） |
| $M_{\rm turn}$ | 全局标量，不进 FFT | 逐格场，单独 r2c |
| 源何时产生 | 在 `EmissivityFields` 中 | 在半径循环的 `calculate_conditional_nion` 中 |
| 源项是否除 $1+\delta$ | **除**（`IonisationBox.c:1073`） | 不除 |
| 复合项是否除 $1+\delta$ | 都除（`IonisationBox.c:1103`） | 都除 |

**同一个 `prepare_box_for_filtering`，两条路径喂给它的东西完全不同：一条搬运已经算好的源，一条搬运将要现算源的边界条件。**

---

## 5 边界策略：UMF 与 CMF 的三处不同步

> 传进去的界相同，不代表积的区间相同。三处不同步，`fix_mean` 就是在吸收它们。

| | UMF（`get_uhmf_averages`） | CMF（`evaluate_*_conditional_*`） |
| :-- | :-- | :-- |
| $M_{\min}$ | 原样 | 同值；但 $M_{\min}\ge M_{\rm cell}$ 时整格返回 0（`hmf.c:1171`） |
| $M_{\max}$ | 原样（见 §1.3） | **实际是 $\min(M_{\max},\,M_{\rm cell})$** |
| $M_{\rm turn}$ | 盒平均 `log10_mturn_acg_ave`（`EmissivityFields.c:248-251`） | 逐格 `log10_mturn_acg_grid[i]`（`map_mass.c:311-313`） |
| $\delta$ | $0$（平均密度） | 逐格 $\delta_0$ |

### 5.1 最易漏的一条：$M_{\rm cell}$ 是 CMF 的硬上限

条件被积函数有一道门：

```c
/* hmf.c:323-325 */
if (sigma1 < sigma_cond) return 0.;   // sigma1 = σ(M), sigma_cond = σ(M_cell)
```

$\sigma$ 随 $M$ 单调下降，所以 $M>M_{\rm cell}$ 时被积函数直接归零：

$$
\text{CMF 区间} = \big[M_{\min},\ \min(M_{\max},M_{\rm cell})\big],\qquad
\text{UMF 区间} = [M_{\min},\,M_{\max}]
$$

默认支 $M_{\max}=10^{16}M_\odot$，$M_{\rm cell}\sim10^{8\text{–}11}M_\odot$，差的 $(M_{\rm cell},M_{\max}]$ **只有 UMF 算**。

`DEXM_ESF` 与 `CHMF_SAMPLER` 两支的 $M_{\max}$ 本就 $\lesssim M_{\rm cell}$，这一段自动消失。

### 5.2 何时两者应当严格相等

三条同时成立时，`fix_mean` 的比值应为 $1$，可直接当自检：

1. $M_{\max}\le M_{\rm cell}$；
2. `USE_METALLICITY=0` 且 `USE_REIONIZATION_PHOTOHEATING_FEEDBACK=0`（$M_{\rm turn}$ 全场一致）；
3. $\delta_0\equiv0$。

### 5.3 另一处不可比：塌缩格

```c
/* hmf.c:1171-1177 */
if (delta2 > MAX_DELTAC_FRAC * get_delta_crit(params.HMF, sigma2, growthf)) {
    ... return nion_fraction_acg(lnM_cond, &params) / exp(lnM_cond);   // 不积分
```

格子整体已坍缩时直接返回"条件质量处一个晕"，**绕过质量上下限**；这类格子仍被计入场平均，会把比例拉偏。

---

## 6 被积函数用到的幂律与拟合公式

审查范围：三条被积链 `nion_fraction_*`、`xray_fraction_*`、`sfrd_*`，以及它们在调用途中经过的标度关系。**共 8 条生效公式 + 3 条已实现但未启用的备选。**

### 6.1 总表

| # | 量 | 形式 | 出处（代码注释） | 依赖参数 | 代码位置 |
| :-- | :-- | :-- | :-- | :-- | :-- |
| 1 | $f_\star(M)$ ACG | 单幂律 + 饱和 | 未注明 | `F_STAR10_ACG` `ALPHA_STAR_ACG` `SIGMA_STAR` | `hmf.c:461-463`、`scaling_relations.c:248-254` |
| 2 | $f_\star(M)$ MCG | 单幂律 + 高质端指数截断 | 未注明 | `F_STAR7_MCG` `ALPHA_STAR_MCG` | `hmf.c:470-477` |
| 3 | $f_{\rm esc}(M)$ | 单幂律 + 饱和 | 未注明 | `F_ESC10_ACG` / `F_ESC7_MCG` `ALPHA_ESC` | `hmf.c:464-465` |
| 4 | $M_{\rm turn}$ 软截断 | 指数 $e^{-M_{\rm turn}/M}$ | 未注明 | `M_TURN_STELLAR_FEEDBACK` `ION_Tvir_MIN` `F_H2_SHIELD` | `hmf.c:467`、`EmissivityFields.c:592-659` |
| 5 | $L_X/{\rm SFR}$ vs $Z$ | 双幂律（高 Z 端 −0.64） | 未注明（默认实现） | `LX_OVER_SFR_ACG/MCG` `SIGMA_LX` | `scaling_relations.c:307-314` |
| 6 | 晕金属性 $Z(M_\star,{\rm sfr},z)$ | 双幂律 + 红移幂 | **arXiv:2504.17254 Eq.14–15** | 6 个硬编码系数（无参数） | `scaling_relations.c:476-497` |
| 7 | X 射线能谱 | 幂律 $E^{-(\alpha_X+1)}$ + 阈值 | 未注明 | `X_RAY_SPEC_INDEX` `NU_X_THRESH` | `heating_helper_progs.c:788-809` |
| 8 | 对数正态散布 | **5 个常量**各乘/除 $e^{\sigma^2/2}$ | 代码注释说明为"模拟散布" | `SIGMA_STAR` `SIGMA_LX` `SIGMA_SFR_LIM` | `scaling_relations.c:193-224` |

### 6.2 $f_\star$：单幂律 + 饱和

$$
f_\star(M)=\min\left[\,f_{\star,10}\left(\frac{M}{10^{10}}\right)^{\alpha_\star},\ 1\,\right]
$$

代码用 log 形式，避免在积分内反复 `pow`：

```c
/* scaling_relations.c:248-254 */
double log_scaling_PL_limit(double lnM, double ln_norm, double alpha, double ln_pivot, double ln_limit) {
    if ((alpha > 0. && lnM > ln_limit) || (alpha < 0. && lnM < ln_limit)) return -ln_norm;
    return alpha * (lnM - ln_pivot);
}
```

饱和点 $M_{\lim}$ 是 $f_\star(M)=1$ 的解，由二分法反解（`Mass_limit_bisection`，`hmf.c:1502`），**不是独立参数**：

```c
/* scaling_relations.c:124-127 */
consts->Mlim_Fstar_acg = Mass_limit_bisection(M_MIN_INTEGRAL, M_MAX_INTEGRAL, alpha_star_acg, fstar_10_acg);
consts->Mlim_Fesc_acg  = Mass_limit_bisection(M_MIN_INTEGRAL, M_MAX_INTEGRAL, alpha_esc, fesc_10_acg);
```

MCG 用 $10^7$ 作 pivot，并在高质端再加一个 $\exp(-M/M_{\rm turn}^{\rm upper})$（`hmf.c:475`）。

### 6.3 $f_{\rm esc}$：同样的单幂律，但归一独立

$$
f_{\rm esc}(M)=\min\left[\,f_{{\rm esc},10}\left(\frac{M}{10^{10}}\right)^{\alpha_{\rm esc}},\ 1\,\right]
$$

与 $f_\star$ 共用 `ALPHA_ESC`，但归一、饱和点各自反解。计算 SFRD 时把 $f_{\rm esc}$ 置 1（`evolve_scaling_constants_sfr`，`scaling_relations.c:139-145`），所以 **sfrd 被积函数不含 f_esc**。

### 6.4 $M_{\rm turn}$ 软截断

不是幂律，是乘在被积函数上的指数：

$$
\frac{d n}{dM}\cdot M\, f_\star\, f_{\rm esc}\cdot e^{-M_{\rm turn}/M}
$$

$M_{\rm turn}$ 本身由温度线与反馈算出（`get_log10_turnovers`，`EmissivityFields.c:592-659`），逐格取值；其盒平均进入 UMF（见 §5）。

### 6.5 $L_X/{\rm SFR}$：双幂律（默认）

$$
\frac{L_X}{\rm SFR}(Z)=L_0\; \frac{1}{\left(Z/Z_p\right)^{-\alpha_{\rm lo}}+\left(Z/Z_p\right)^{-\alpha_{\rm hi}}},
\qquad \alpha_{\rm lo}=0,\ \alpha_{\rm hi}=-0.64,\ Z_p=0.05\,Z_\odot
$$

```c
/* scaling_relations.c:307-314 */
double lx_on_sfr_doublePL(double metallicity, double lx_constant) {
    double hi_z_index = -0.64;  // power-law index of LX/SFR at high-z
    double lo_z_index = 0.;
    double z_pivot = 0.05;      // Z at which LX/SFR == lx_constant / 2
    return lx_constant * scaling_double_PL(metallicity, lo_z_index, 1., hi_z_index, z_pivot);
}
```

`USE_METALLICITY=0` 时**这条幂律整个不执行**，直接返回常数 $L_0$（`scaling_relations.c:338-345`）——此时 X 射线不做积分，只是 $L_0\times{\rm sfrd}$。

### 6.6 晕金属性：唯一注明出处的拟合

```c
/* scaling_relations.c:476-497 */
// This function follows Eq. 14 and 15 in https://arxiv.org/pdf/2504.17254
double redshift_scaling = pow(10, -0.056 * redshift + 0.064);
M0 = 1.28825e10 * pow(sfr * physconst.s_per_yr, 0.56);
stellar_term = pow(1 + pow(stellar / M0, -2.1), -0.148);
z_sample = 1.23 * stellar_term * redshift_scaling;
```

$$
Z = 1.23\left[1+\left(\frac{M_\star}{M_0}\right)^{-2.1}\right]^{-0.148}10^{-0.056z+0.064},
\qquad M_0=1.288\times10^{10}\left(\frac{\rm sfr}{\rm M_\odot/yr}\right)^{0.56}
$$

**6 个系数全部硬编码**，`AstroParams` 里没有对应旋钮——想改只能改代码。

### 6.7 X 射线能谱

```c
/* heating_helper_progs.c:807-808 */
return species_sum * pow(nu / (NU_X_THRESH * eV_to_Hz), -X_RAY_SPEC_INDEX - 1);
```

$$
J_X(\nu)\propto \left(\frac{\nu}{\nu_{\rm th}}\right)^{-(\alpha_X+1)}\Theta(\nu>\nu_{\rm th}),
$$

$\alpha_X$ 由 `X_RAY_SPEC_INDEX` 控制，阈值由 `NU_X_THRESH` 控制；`species_sum` 里还有三条光电离截面（HI/HeI/HeII），那些是原子数据表，不是拟合。

### 6.8 对数正态散布：乘性因子 $e^{\sigma^2/2}$，改归一不改形状

**触发条件**：`HALO_SCALING_RELATIONS_MEDIAN = 1`（标度关系给的是**中位数**，这里换成**均值**）。
**应用位置**：`add_integral_contribution` 开头、**建表之前**，作用于 `ScalingConstants` 的**副本**：

```c
/* EmissivityFields.c:418-422 */
ScalingConstants _ev_consts = *consts;
ScalingConstants *ev_consts = &_ev_consts;
if (astro_options_global->HALO_SCALING_RELATIONS_MEDIAN)
    _ev_consts = mimic_scatter_in_consts(consts);
```

**它改的是 5 个常量 + 2 个派生量**，不是只改 $f_{\star,10}$：

| 常量 | 改成 | $\sigma$ 来自 | 影响哪条积分 |
| :-- | :-- | :-- | :-- |
| `fstar_10_acg` | $\times e^{\sigma_\star^2/2}$ | `SIGMA_STAR` | nion / sfrd / xray |
| `fstar_7_mcg` | $\times e^{\sigma_\star^2/2}$ | `SIGMA_STAR` | MCG 三项 |
| `lx_over_sfr_acg` | $\times e^{\sigma_X^2/2}$ | `SIGMA_LX` | xray |
| `lx_over_sfr_mcg` | $\times e^{\sigma_X^2/2}$ | `SIGMA_LX` | MCG xray |
| `sfr_timescale` | $\div e^{\sigma_{\rm lim}^2/2}$ | `SIGMA_SFR_LIM` | sfrd / xray |
| `Mlim_Fstar_acg` / `_mcg` | 二分法**重算** | — | 形状的饱和点 |

```c
/* scaling_relations.c:201-224 */
ev_consts.fstar_10_acg   *= exp(0.5 * pow(sigma_star, 2));
ev_consts.fstar_7_mcg    *= exp(0.5 * pow(sigma_star, 2));
ev_consts.lx_over_sfr_acg *= exp(0.5 * pow(sigma_xray, 2));
ev_consts.lx_over_sfr_mcg *= exp(0.5 * pow(sigma_xray, 2));
ev_consts.sfr_timescale  /= exp(0.5 * pow(sigma_sfr_lim, 2));
ev_consts.Mlim_Fstar_acg = Mass_limit_bisection(...);
```

**为什么能提到积分号外**：被积函数对 $X$ 是线性的，且因子与 $M$ 无关：

$$
\langle X\rangle_{\log N}=\bar X\,e^{\sigma^2/2}
\quad\Longrightarrow\quad
\int \frac{dn}{dM}\langle X\rangle\,dM \;=\; e^{\sigma^2/2}\int \frac{dn}{dM}\bar X\,dM
$$

而代码本来就把归一化放在外面（被积函数只带**形状**，见 §6.2），所以 e 因子落在**前置系数**上：

```c
/* hmf.c:1348-1349 —— SFRD 的前置系数 */
return sfrd_integral * RHOcrit * OMb * sc->fstar_10_acg / sc->sfr_timescale;
```

SFRD 的净效应：

$$
\frac{\dot\rho_\star^{\sigma}}{\dot\rho_\star^{\sigma=0}}
= e^{\sigma_\star^2/2}\;e^{+\sigma_{\rm lim}^2/2}
$$

**三处不是纯乘性，因此只是近似**（代码注释也承认）：

| 环节 | 为什么提不出来 |
| :-- | :-- |
| SSFR 散布 | `sfr_timescale` 同时进入金属性 $Z({\rm sfr})$ 与 $L_X$，非线性。代码用 `SIGMA_SFR_LIM` 作下限近似，注释：`This is a lower-limit ... TODO: Something better than this` |
| 金属性散布 | $L_X/{\rm SFR}(Z)$ 是带膝双幂律，$\langle L_X(Z)\rangle\neq L_X(\langle Z\rangle)$ |
| $M_{\rm turn}$ 散布 | 出现在 $e^{-M_{\rm turn}/M}$ 指数里，与 $M$ 强耦合 |

**一个副作用**：因为 `Mlim` 重算，改 `SIGMA_STAR` 不只让结果乘一个常数——**条件表整体重新生成**，饱和点位置也跟着变。这也是它必须在建表前应用的原因。

### 6.9 已实现但未启用的备选（`get_lx_on_sfr` 里被注释掉）

| 备选 | 形式 | 出处 |
| :-- | :-- | :-- |
| `lx_on_sfr_Lehmer` | 双幂律 + 指数光度函数，积分成不完全 Gamma | **Lehmer+2021** |
| `lx_on_sfr_PL_Kaur` | 一阶幂律 + SFR 交叉项 | **Kaur+22** |
| `lx_on_sfr_Schechter` | Schechter 型（带翻转金属性） | **Kaur+22** |

三者都写好了，`get_lx_on_sfr` 只调默认的双幂律（`scaling_relations.c:338-345`，其余三行是注释）。**图上如果为它们画了节点，其实是死代码。**

### 6.10 审查结论

- **真正进入被积函数的幂律只有两条**：$f_\star(M)$ 与 $f_{\rm esc}(M)$（同一种单幂律形式，参数不同）；
- **依赖金属性的有两条**：$L_X/{\rm SFR}(Z)$ 双幂律、$Z(M_\star,{\rm sfr},z)$ 拟合，且第二条硬编码；
- **能谱是一条独立幂律**，只影响 X 射线加热/电离的积分核；
- **散布不是幂律**，它改归一，不改形状；
- **出处标注状况**：只有 `get_halo_metallicity`（arXiv:2504.17254）与三个未启用的 $L_X$ 备选（Lehmer+2021、Kaur+22）在代码注释里写了文献；$f_\star$、$f_{\rm esc}$、默认双幂律、能谱指数**都没有注明出处**，继承自 21cmFAST 的历史参数化（Mesinger+2011 → Park+2019 一线）。

---

## 7 ACG 与 MCG 的差异

两套星族共用同一个积分骨架，差别如下。全部由 `USE_MCGS` 开关决定 MCG 是否存在。

### 7.1 差异总表

| 项 | ACG | MCG | 代码 |
| :-- | :-- | :-- | :-- |
| 质量归一 | $f_{\star,10}$ | $f_{\star,7}$ | `scaling_relations.c:49-50 / 58-59` |
| 幂律指数 | `ALPHA_STAR_ACG` | `ALPHA_STAR_MCG` | 同上 |
| 逃逸分数归一 | $f_{{\rm esc},10}$ | $f_{{\rm esc},7}$ | `scaling_relations.c:74-75` |
| 逃逸分数指数 | `ALPHA_ESC` | `ALPHA_ESC`（共用） | 同上 |
| 电离光子数 | `POP2_ION` | `POP3_ION` | `scaling_relations.c:84-85` |
| 幂律 pivot | $10^{10}M_\odot$ | $10^{7}M_\odot$ | `hmf.c:462-463 / 471-472` |
| 低质端截断 | $e^{-M_{\rm turn}^{\rm acg}/M}$ | $e^{-M_{\rm turn}^{\rm mcg}/M}$ | `hmf.c:467 / 476` |
| **高质端截断** | **无** | $e^{-M/M_{\rm turn}^{\rm upper}}$ | `hmf.c:476` |
| **生存判据** | **无** | `mturn_acg > atomic_cooling_threshold × 1.001` 时整支归零 | `hmf.c:1357`、`1389` |
| **积分下限** | **两支共用同一个 `M_min`**（`EmissivityFields.c:763`）：`USE_MCGS=0` → `TtoM(z, ION_Tvir_MIN, μ)`；`USE_MCGS=1` → $10^5M_\odot$（**ACG 也一起被覆盖**）；质量依赖模型再 `/50` | ← 同左，不是独立取值 | `hmf.c:1547-1585` |

### 7.2 被积函数

$$
\text{ACG}:\quad M f_\star^{10}(M)f_{\rm esc}^{10}(M)\,e^{-M_{\rm turn}^{\rm acg}/M}
$$

$$
\text{MCG}:\quad M f_\star^{7}(M)f_{\rm esc}^{7}(M)\,e^{-M/M_{\rm turn}^{\rm upper}}\,e^{-M_{\rm turn}^{\rm mcg}/M}
$$

```c
/* hmf.c:461-467 */
double Fstar = log_scaling_PL_limit(lnM, p.f_star_norm, p.alpha_star, 10 * M_LN10, p.Mlim_star);
double Fesc  = log_scaling_PL_limit(lnM, p.f_esc_norm, p.alpha_esc, 10 * M_LN10, p.Mlim_esc);
return exp(Fstar + Fesc - p.Mturn_acg / exp(lnM) + lnM);

/* hmf.c:470-477 */
double Fstar = log_scaling_PL_limit(lnM, p.f_star_norm, p.alpha_star, 7 * M_LN10, p.Mlim_star);
double Fesc  = log_scaling_PL_limit(lnM, p.f_esc_norm, p.alpha_esc, 7 * M_LN10, p.Mlim_esc);
return exp(Fstar + Fesc - M / p.Mturn_upper - p.Mturn_mcg / M + lnM);
```

### 7.3 生存判据（仅 MCG）

```c
/* hmf.c:1357-1360，nion / sfrd / xray 三处各有一份 */
if (mturn_acg > sc->atomic_cooling_threshold * 1.001) return 0.;
```

各项含义：

| 项 | 是什么 | 量纲 |
| :-- | :-- | :-- |
| `mturn_acg` | 该格 ACG 翻转质量（反馈开时逐格，关时用全场值） | $M_\odot$ |
| `atomic_cooling_threshold` | `TtoM(z, 10^4{\rm K}, \mu=0.59)`（`thermochem.c:277`） | $M_\odot$ |
| `1.001` | 浮点容差，避免两边恰好相等时误判 | — |

**两个质量相比，不涉及密度、也不存在任何“δ 阈值”。**

判据含义：ACG 翻转质量被抬到原子冷却线之上，说明该处小质量晕已被反馈压光，分子冷却晕（质量更小）不可能存在，故 MCG 归零。ACG 分支没有这条判据。

反馈关闭时 `mturn_acg` 取全场值：

```c
/* scaling_relations.c:88，红移演化时在 :182 重算 */
consts->mturn_acg_homogeneous = fmax(atomic_cooling_threshold(redshift),
                                     M_TURN_STELLAR_FEEDBACK);
```

所以把 `M_TURN_STELLAR_FEEDBACK` 设到原子冷却线上方时，判据恒成立，**MCG 全场为零**。

### 7.4 下限与饱和点

- 开 `USE_MCGS` 时，`minimum_source_mass` 直接返回 `M_MIN_INTEGRAL`（$10^5M_\odot$），覆盖 `M_MIN_in_Mass` 与 `TtoM` 两条路径（`hmf.c:1555-1557`）；该下限由三张条件表共用。
- MCG 的饱和点按 $f_{\star,7}(M)\cdot10^{3\alpha}$ 反解（`scaling_relations.c:129-135`），保证 pivot 从 $10^{10}$ 换到 $10^7$ 后仍对应同一 $f_\star=1$ 质量。

### 7.5 开关

| 开关 | 作用 |
| :-- | :-- |
| `USE_MCGS` | MCG 分支是否计算；同时决定下限被覆盖为 $10^5M_\odot$ |
| `USE_REIONIZATION_PHOTOHEATING_FEEDBACK` | 决定 ACG 表是否升为 2D；其取值也决定 6.3 的判据是否常触发 |

## 8 输入场与产物

### 8.1 输入

| 场 | 字段 | dim | 条件 |
| :-- | :-- | :-- | :-- |
| IC | `hires_density` | `DIM` | 拉格朗日网格源，`PERTURB_ON_HIGH_RES=1` |
| IC | `lowres_density` | `HII_DIM` | 拉格朗日网格源，`PERTURB_ON_HIGH_RES=0` |
| IC | `hires_vx/vy/vz` | `DIM` | 同上第一种 |
| IC | `lowres_vx/vy/vz` | `HII_DIM` | 同上第二种 |
| IC | `*_vx/vy/vz_2LPT` | 同上 | 上述两者，且 `PERTURB_ALGORITHM=2LPT` |
| IC | `lowres_vcb` | `HII_DIM` | `V_CB_MODEL=FLUCTS` 且 `USE_MCGS=1` |
| PF | `density` | `HII_DIM` | 欧拉网格源（`E-INTEGRAL`、`CONST_ION_EFF`） |
| PF | `velocity_x/y/z` | `HII_DIM` | 不进入本场 |

网格方式（欧拉 / 拉格朗日）与质量依赖性相互独立：`E-INTEGRAL` 是欧拉网格 + 质量依赖，`CONST_ION_EFF` 是欧拉网格 + 质量无关。

IC 密度是线性场，进入 CMF 前乘 $D(z)$；PF 密度已是非线性场，直接使用。

### 8.2 产物

| 场 | dim | 条件 | 内容 |
| :-- | :-- | :-- | :-- |
| `n_ion` | `HII_DIM` | 恒有 | 电离光子产额密度 |
| `xray_emissivity` | `HII_DIM` | `USE_TS_FLUCT=1` | X 射线发射率 |
| `sfrd_acg` | `HII_DIM` | `USE_TS_FLUCT=1` | ACG 恒星形成率密度 |
| `sfrd_mcg` | `HII_DIM` | `USE_TS_FLUCT=1` 且 `USE_MCGS=1` | MCG 恒星形成率密度 |
| `fesc_weighted_sfrd` | `HII_DIM` | `RECOMB_MODEL≠none` 且拉格朗日网格源 | `n_ion × ρ̄_b/t★`（单晕为 `Nγ·fesc·SFR`），$f_{\rm esc}$ 加权的**电离光子产生率密度** |
| `halo_number` | `HII_DIM` | `EXTRA_EMISSIVITY_FIELDS=1` | 晕数密度 |
| `halo_mass_density` | `HII_DIM` | `EXTRA_EMISSIVITY_FIELDS=1` | 晕质量密度 |
| `stellar_mass_density_acg` | `HII_DIM` | `EXTRA_EMISSIVITY_FIELDS=1` | 恒星质量密度 |
| `stellar_mass_density_mcg` | `HII_DIM` | `EXTRA_EMISSIVITY_FIELDS=1` 且 `USE_MCGS=1` | 恒星质量密度（MCG） |

另有两个标量：`log10_mturn_acg_ave`、`log10_mturn_mcg_ave`（全场 $\log_{10}M_{\rm turn}$ 平均）。

所有产物恒为 `HII_DIM`，与 `DIM` 无关。

---

## 9 反馈量：$J_{21}$、$v_{\rm cb}$、$\Gamma_{12}$、$z_{\rm reion}$

这四个量不进任何被积权重，只通过 `compute_mturns_inhomogeneous`（`thermochem.c:324-341`）改写 $M_{\rm turn}$。因此它们的作用形态统一：**抬高最小成晕质量 → 压低低质量端的全部产出**，幂律形状与权重不变。

| 量 | 单位 | 含义 | 作用于 | 开关 |
| :-- | :-- | :-- | :-- | :-- |
| $J_{21}$ | $10^{-21}\,{\rm erg\,s^{-1}cm^{-2}Hz^{-1}sr^{-1}}$ | LW 背景强度 | 仅 MCG | `USE_MCGS` 且 $z<$ `Z_HEAT_MAX` |
| $v_{\rm cb}$ | ${\rm km\,s^{-1}}$ | 重子—暗物质相对速度 | 仅 MCG | `V_CB_MODEL`（`FLUCTS` 逐格，`AVG_AUTO` 取均值，`NO` 为 0）且 `USE_MCGS` |
| $\Gamma_{12}$ | $10^{-12}\,{\rm s^{-1}}$ | 逐格光致电离率 | ACG 与 MCG | `USE_REIONIZATION_PHOTOHEATING_FEEDBACK` |
| $z_{\rm reion}$ | — | 该格首次被电离的红移 | 同上 | 同上 |

读取点 `EmissivityFields.c:605-625`：只有 $z<$ `Z_HEAT_MAX` 才读上游场，更早一律取 0。

### 9.1 $J_{21}$：H$_2$ 的光解离

$$
f_{\rm LW}=1+A_{\rm LW}\,J_{21}^{\beta_{\rm LW}},\qquad A_{\rm LW}=2.0,\ \beta_{\rm LW}=0.6
$$

$$
M^{\rm mcg}_{\rm fdbk}=3.314\times10^{7}\,(1+z)^{-1.5}\,f_{\rm LW}\,f_{\rm vcb}\quad(f_{\rm vcb}\ \text{见 8.2})
$$

LW 光子打在 H$_2$ 的 Lyman-Werner 带上，把分子解离掉。分子冷却失效 → 气体要等到更高质量的晕里才能塌缩，所以阈值被乘上一个随 $J_{21}$ 单调增的因子（Schauer+20 联合拟合，`thermochem.c:281-304`）。

只作用于 MCG：ACG 靠原子冷却线（Ly$\alpha$、金属线）冷却，不依赖 H$_2$。

### 9.2 $v_{\rm cb}$：重子—暗物质相对速度

$$
f_{\rm vcb}=\left(1+A_{\rm vcb}\frac{v_{\rm cb}}{\sigma_{\rm vcb}}\right)^{\beta_{\rm vcb}},\qquad A_{\rm vcb}=1.0,\ \beta_{\rm vcb}=1.8
$$

$\sigma_{\rm vcb}=\langle v_{\rm cb}\rangle\sqrt{3\pi/8}\approx29.3\,{\rm km\,s^{-1}}$ 是解耦时刻的 rms 值（Maxwell-Boltzmann 分布下的修正）。

复合之后重子与暗物质的相对速度因 Silk 阻尼而残留，幅度可达百米每秒量级，在低质量晕里表现为"气体被整体推离势阱中心"，H$_2$ 来不及形成。于是与 $J_{21}$ 一样只乘在 MCG 阈值上（`thermochem.c:295-303`）。

取值由 `V_CB_MODEL` 决定：`FLUCTS` 逐格读 `lowres_vcb`；`AVG_AUTO` 用全场均值 `V_CB_AVG`；`NO` 时 $v_{\rm cb}=0$、$f_{\rm vcb}=1$。

### 9.3 $\Gamma_{12}$ 与 $z_{\rm reion}$：再电离的光电加热

$$
M^{r}_{\rm turn}=3\times10^{9}\,\big(2\,\Gamma_{12}\big)^{0.17}\left(\frac{1+z}{10}\right)^{-2.1}
\left[1-\left(\frac{1+z}{1+z_{\rm IN}}\right)^{2}\right]^{2.5}
$$

$\Gamma_{12}$ 是背景电离强度，$z_{\rm IN}=z_{\rm reion}$ 是该格被点亮（或将被点亮）的时刻，方括号项描述"背景辐射已经作用了多久"。物理过程：电离背景对已坍缩气体做光电加热，使其超出晕的引力势阱、无法继续凝聚（Sobacchi & Mesinger 2013，`thermochem.c:306-313`）。

合成规则（`thermochem.c:324-341`）：

$$
M^{\rm acg}_{\rm turn}=\max\!\big(M^{\rm acg}_{\rm homo},\,M^{r}_{\rm turn}\big),\qquad
M^{\rm mcg}_{\rm turn}=\max\!\big(M^{\rm mcg}_{\rm fdbk},\,M^{r}_{\rm turn}\big)
$$

$\max$ 意味着这两个量**只会抬高阈值、不会降低**；$z>z_{\rm IN}$ 时反馈项返回 $10^{-40}$，等价于关闭。

### 9.4 三点口径

- $\Gamma_{12}$ 只在格子**首次**越过电离阈时写一次（`IonisationBox.c:1130-1141`，光子饥饿估值），之后的演化不再更新，EoR 之后的抑制偏低。
- `V_CB_MODEL=NO` 时 $f_{\rm vcb}=1$，但 `USE_MCGS=0` 时整条 MCG 分支不存在，两项都不生效。
- `RECOMB_MODEL=none` 时 $\Gamma_{12}$ 场保持 0 → 再电离反馈形同关闭；同理 `USE_MCGS=0` 时 $J_{21}$ 不被读取。两者都是"开关开了但上游没给值"的静默失效。
