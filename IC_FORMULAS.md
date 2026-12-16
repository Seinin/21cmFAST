# 21cmFAST 初始条件（IC）场生成——公式全集

> 对应源码：`src/py21cmfast/src/InitialConditions.c`
> 辅助：`cosmology.c`、`filtering.c`、`indexing.c`、`map_mass.c`、`PerturbedField.c`、`dft.c`

---

## 0. 流水线总览

```text
   P(k) ──> 高斯抽样 δ(k) ──> Hermitian 补全 ──> 一阶: Ψ₁ = ik/k² δ
                                                        │
                                                        ├─> 位移增量 → CIC → δ(x,z)
                                                        │
                                                        └─> 二阶: ∇²φ₂ = Σ[ΨiiΨjj − Ψij²]
                                                                  └─> Ψ₂ = −∇∇⁻²(∇²φ₂)
```

数学主线：

$$
\mathbf x(\mathbf q,z)=\mathbf q+D_1(z)\Psi_1(\mathbf q)+D_2(z)\Psi_2(\mathbf q),\qquad D_2=-\tfrac{3}{7}D_1^2
$$

---

## 1. k 空间网格

$$
\mathbf k=\Big(\frac{2\pi n_x}{L_x},\ \frac{2\pi n_y}{L_y},\ \frac{2\pi n_z}{L_z}\Big),\qquad n_a\in\Big[-\frac{N_a}{2},\ \frac{N_a}{2}\Big)
$$

$$
k_a(n)=\begin{cases} n\,\dfrac{2\pi}{L_a}, & n\le \dfrac{N_a}{2}\\[2mm] (n-N_a)\,\dfrac{2\pi}{L_a}, & n>\dfrac{N_a}{2}\end{cases}
$$

$$
k=|\mathbf k|,\qquad k_{\rm Nyq}=\frac{\pi N}{L},\qquad \Delta k=\frac{2\pi}{L}
$$

代码：`indexing.h` → `index_to_k()`

- 采样要求：$k_{a,\max}=N_a\Delta k_a/2 \le k_{\rm Nyq}$
- `D_PARA = NON_CUBIC_FACTOR * DIM`，保证 $\Delta x$ 三轴相等

---

## 2. 线性功率谱

### 2.1 原初曲率谱（无量纲）

$$
\Delta^2_\zeta(k)=A_s\Big(\frac{k}{k_{\rm pivot}}\Big)^{n_s-1},\qquad k_{\rm pivot}=0.05\ \mathrm{Mpc}^{-1}
$$

代码：`cosmology.c:243` → `primordial_curvature_power_spectrum()`

### 2.2 传递函数

$$
T(k)=\frac{f(k,z=0)}{\zeta(k)}\qquad(\text{CLASS 约定})
$$

| `POWER_SPECTRUM` | 编号 | 来源                 |
| :----------------- | ---: | :------------------- |
| `EH`             |    0 | Eisenstein & Hu 1999 |
| `BBKS`           |    1 | Bardeen et al. 1986  |
| `EFSTATHIOU`     |    2 | Efstathiou 1992      |
| `PEEBLES`        |    3 | Peebles 1993         |
| `WHITE`          |    4 | White 1994           |
| `CLASS`          |    5 | CLASS 输出           |

**约定修正**（`cosmology.c:288-291, 322-324`）：

$$
T\leftarrow k^2T\qquad(\texttt{POWER\_SPECTRUM}<5)
$$

原因：非 CLASS 的 $T$ 在 $k\to0$ 趋于 1，而 CLASS 的 $T=\delta/\zeta$ 在 $k\to0$ 趋于 $k^2$。

### 2.3 物质功率谱

$$
\boxed{P(k)=\sigma_{\rm norm}\cdot\Delta^2_\zeta(k)\cdot\frac{T^2(k)}{k^3}}\qquad[\mathrm{Mpc}^3]
$$

代码：`cosmology.c:294` → `power_in_k()`

等价形式：

$$
\Delta^2(k)\equiv\frac{k^3P(k)}{2\pi^2}=\frac{\sigma_{\rm norm}}{2\pi^2}\,\Delta^2_\zeta(k)T^2(k)
$$

### 2.4 归一化常数

$$
\sigma_{\rm norm}=\begin{cases} 2\pi^2, & \texttt{USE\_SIGMA\_8=False}\\[1mm] \Big(\dfrac{\texttt{SIGMA\_8}}{\sigma_{z=0}(R_8)}\Big)^2, & \texttt{USE\_SIGMA\_8=True}\end{cases}
$$

$$
R_8=\frac{8}{h}\ \mathrm{Mpc},\qquad \sigma^2(R)=\int\frac{d^3k}{(2\pi)^3}P(k)W^2(kR)
$$

代码：`cosmology.c:563-589`

### 2.5 vcb 功率谱压制（可选）

$$
P(k)\leftarrow P(k)\Big[1-A_{\rm VCB}\exp\Big(-\frac{\ln^2(k/K_{\rm VCB})}{2\sigma^2_{k,\rm VCB}}\Big)\Big]
$$

代码：`cosmology.c:299`

---

## 3. 高斯随机场抽样

$$
a,\ b\sim\mathcal N(0,1)\quad\text{独立}
$$

$$
\boxed{\delta(\mathbf k)=\sqrt{\frac{V\,P(k)}{2}}\,(a+ib)}
$$

代码：`InitialConditions.c:129-130`

**验证**：

$$
\langle|\delta_{\mathbf k}|^2\rangle=\frac{VP}{2}\underbrace{\langle a^2+b^2\rangle}_{=2}=V P(k)\ \checkmark
$$

等价于

$$
\big\langle|\delta_{\mathbf k}|^2\big\rangle=(2\pi)^3P(k)\delta_D(\mathbf k+\mathbf k')
$$

在离散盒里退化为 $VP(k)$。

---

## 4. Hermitian 补全

实数场要求

$$
\delta(-\mathbf k)=\delta^*(\mathbf k)
$$

代码：`InitialConditions.c:26-101` → `adj_complex_conj()`

| 情形                                                          | 处理                                       |
| :------------------------------------------------------------ | :----------------------------------------- |
| $\mathbf k=0$（DC）                                         | 置零                                       |
| 7 个角点 $(\frac{N_x}{2},\frac{N_y}{2},\frac{N_z}{2})$ 组合 | 取实部 $\operatorname{Re}\delta$         |
| $k_z=0$ 平面                                                | $\delta(\mathbf k)=\delta^*(-\mathbf k)$ |
| $k_z=N_z/2$ 平面                                            | 同上（Nyquist 自共轭）                     |
| 其余                                                          | $\delta(\mathbf k)=\delta^*(-\mathbf k)$ |

**并行策略**：只写 $k_x<N_x/2$、只读 $k_x>N_x/2$，两片不重叠 ⇒ 免锁。

---

## 5. FFT 归一化

$$
V=L_xL_yL_z,\qquad N^3=N_xN_yN_z
$$

裸 FFTW（`dft.c`，无内部归一化）：

$$
\text{c2r: }\ b_n=\sum_k B_k e^{i\mathbf k\mathbf x}=V\,b(\mathbf x)
$$

$$
\text{r2c: }\ B_k=\sum_n b_n e^{-i\mathbf k\mathbf x}=\frac{N^3}{V}\,b(\mathbf k)
$$

| 位置                                | 除法                                   | 抵消                |
| :---------------------------------- | :------------------------------------- | :------------------ |
| `InitialConditions.c:356`（ZA）   | `/ VOLUME`                           | 1 次 c2r            |
| `InitialConditions.c:494`（2LPT） | `/ VOLUME / VOLUME / TOT_NUM_PIXELS` | 2 次 c2r + 1 次 r2c |
| `InitialConditions.c:233`（vcb）  | `/ VOLUME`                           | 1 次 c2r            |

---

## 6. 一阶（Zel'dovich 近似）

### 6.1 方程

$$
\nabla\cdot\Psi_1=-\delta,\qquad \nabla\times\Psi_1=0
$$

$$
\Psi_1=-\nabla\phi_1,\qquad \nabla^2\phi_1=\delta
$$

### 6.2 复空间（Fourier）

$$
\boxed{\Psi_{1,a}(\mathbf k)=\frac{i k_a}{k^2}\,\delta(\mathbf k)}
$$

### 6.3 实空间

$$
\Psi_{1,a}(\mathbf x)=\frac{1}{V}\sum_{\mathbf k}\frac{i k_a}{k^2}\delta(\mathbf k)\,e^{i\mathbf k\mathbf x}
$$

### 6.4 位移

$$
\mathbf x=\mathbf q+\Delta D_1\,\Psi_1(\mathbf q)
$$

$$
\Delta D_1=D_1(z)-D_1(z_{\rm init})
$$

换算成网格单位（`map_mass.c:165-168`）：

$$
f_a=\frac{\Delta D_1\,N_a}{L_a}=\frac{\Delta D_1}{\Delta x_a}
$$

$$
\texttt{pos}_a=\texttt{q}_a+f_a\,\Psi_{1,a}
$$

---

## 7. 二阶（2LPT）

### 7.1 增长因子

$$
\boxed{D_2(z)=-\frac{3}{7}\big[D_1(z)\big]^2}
$$

代码：`map_mass.c:159, 162-163`

$$
\Delta D_2=-\frac{3}{7}\big(D_1^2-D_{1,\rm init}^2\big)<0
$$

### 7.2 一阶场的二阶混合偏导

$$
\partial_j\Psi_{1,i}(\mathbf k)=(ik_j)\cdot\frac{ik_i}{k^2}\delta(\mathbf k)=-\frac{k_ik_j}{k^2}\delta(\mathbf k)
$$

代码：`InitialConditions.c:290` → `compute_f_laplacian()`

与势的 Hessian 关系：

$$
\Psi_{1,i,j}\equiv\partial_j\Psi_{1,i}=-\partial_i\partial_j\phi_1=-\phi_{,ij}
$$

### 7.3 二阶泊松方程（Eq. D13b）

$$
\boxed{\nabla^2\phi_2=\sum_{i>j}\Big[\Psi_{1,i,i}\Psi_{1,j,j}-\big(\Psi_{1,i,j}\big)^2\Big]=\sum_{i>j}\Big[\phi_{,ii}\phi_{,jj}-\big(\phi_{,ij}\big)^2\Big]}
$$

展开（三对）：

$$
\nabla^2\phi_2=\big(\phi_{,xx}\phi_{,yy}-\phi_{,xy}^2\big)+\big(\phi_{,yy}\phi_{,zz}-\phi_{,yz}^2\big)+\big(\phi_{,xx}\phi_{,zz}-\phi_{,xz}^2\big)
$$

### 7.4 二阶位移

$$
\Psi_2=-\nabla\phi_2,\qquad \phi_2=\nabla^{-2}\big(\nabla^2\phi_2\big)
$$

$$
\boxed{\Psi_{2,a}(\mathbf k)=\frac{i k_a}{k^2}\big(\nabla^2\phi_2\big)_{\mathbf k}=-i k_a\phi_2(\mathbf k)=\nabla_a\phi_2(\mathbf k)}
$$

代码：`InitialConditions.c:511` → `compute_f_gradient()`

**存储约定**：存的是 $+\nabla\phi_2=-\Psi_{2,a}$（与一阶 $+\Psi_1$ 相反），由 `map_mass.c:195` 的 `-=` 抵回。

### 7.5 位移合成

$$
\mathbf x=\mathbf q+\Delta D_1\Psi_1+\Delta D_2\Psi_2
$$

## 8. 线性增长因子 $D_1(z)$

### 8.1 导出（线性微扰论）

共动坐标、物理时间，三条方程：

$$
\frac{\partial\delta}{\partial t}+\frac1a\nabla\cdot\big[(1+\delta)\mathbf v\big]=0
$$

$$
\frac{\partial\mathbf v}{\partial t}+H\mathbf v+\frac1a(\mathbf v\cdot\nabla)\mathbf v=-\frac1a\nabla\phi
$$

$$
\nabla^2\phi=4\pi G\,\bar\rho\,a^2\delta
$$

线性化（$\delta\ll1$，$|\mathbf v|$ 小，舍去 $\delta\mathbf v$ 与 $(\mathbf v\cdot\nabla)\mathbf v$）：

$$
\dot\delta=-\frac1a\nabla\cdot\mathbf v,\qquad \dot{\mathbf v}+H\mathbf v=-\frac1a\nabla\phi
$$

对连续性方程再求导并代入欧拉、泊松：

$$
\boxed{\ddot\delta+2H\dot\delta=4\pi G\,\bar\rho\,\delta}
$$

傅里叶分解，每个 $\mathbf k$ 模满足同一方程，且系数只依赖 $t$：

$$
\ddot\delta_{\mathbf k}+2H\dot\delta_{\mathbf k}=4\pi G\bar\rho\,\delta_{\mathbf k}\ \Longrightarrow\ \delta_{\mathbf k}(t)=D(t)\,C_{\mathbf k}
$$

二阶方程有增长模与衰减模两解，只取增长模，归一化 $D(0)=1$：

$$
\delta_{\mathbf k}(z)=D_1(z)\,\delta_{\mathbf k}(0)\ \Longrightarrow\ \boxed{\delta(\mathbf q,z)=D_1(z)\,\delta_0(\mathbf q)}
$$

$D_1$ 与 $\mathbf k$ 无关 ⇒ **空间形状不随红移改变，只有振幅增长**：

$$
P(k,z)=D_1^2(z)\,P(k,0)
$$

失效条件：$\delta\sim1$ 时被舍去的非线性项不可忽略——正是 2LPT 的补充对象。

### 8.2 定义与方程

代码：`cosmology.c:705` → `dicke()`

满足的方程：

$$
D_1''+\Big(\frac{3}{a}+\frac{H'}{H}\Big)D_1'=\frac{3}{2}\frac{\Omega_mH_0^2}{a^5H^2}D_1,\qquad D_1(0)=1
$$

### 8.3 解析分支

**(a) EdS**（$\Omega_m=1$）：

$$
D_1(z)=\frac{1}{1+z}
$$

**(b) 平直 $\Lambda$CDM**（Liddle et al.）：

$$
\Omega_m(z)=\frac{\Omega_m(1+z)^3}{\Omega_\Lambda+\Omega_m(1+z)^3+\Omega_r(1+z)^4}
$$

$$
d(\Omega)=\frac{2.5\,\Omega}{\dfrac{1}{70}+\dfrac{\Omega(209-\Omega)}{140}+\Omega^{4/7}}
$$

$$
D_1(z)=\frac{1}{1+z}\cdot\frac{d(\Omega_m(z))}{d(\Omega_m)}
$$

**(c) 开放、$\Lambda=0$**（Peebles p.53）：

$$
x=\frac{1}{\Omega_m}-1,\qquad x_z=\frac{x}{1+z}
$$

$$
d(x)=1+\frac{3}{x}+\frac{3\sqrt{1+x}}{x^{3/2}}\ln\Big(\sqrt{1+x}-\sqrt{x}\Big)
$$

$$
D_1(z)=\frac{d(x_z)}{d(x)}
$$

**(d)  quintessence**：未实现，`Throw`

### 8.4 性质

$$
P(k,z)=D_1^2(z)\,P(k,0)\qquad(D_1\ \text{与}\ k\ \text{无关})
$$

---

## 9. 低通滤波（抗混叠）

### 9.1 实空间 top-hat（`FILTER_TOPHAT=0`）

$$
W(x)=\frac{3}{x^3}\big(\sin x-x\cos x\big),\qquad x=kR
$$

小 $x$ 展开（`filtering.c:19-23`）：

$$
W(x)\simeq 1-\frac{x^2}{10}\qquad(x<10^{-4})
$$

### 9.2 其它滤波器

| 类型                | 编号 | 窗函数                             |
| :------------------ | ---: | :--------------------------------- |
| `FILTER_TOPHAT`   |    0 | $\dfrac{3(\sin x-x\cos x)}{x^3}$ |
| `FILTER_SHARP_K`  |    1 | $\Theta(1-0.4136\,kR)$           |
| `FILTER_GAUSSIAN` |    2 | $\exp(-0.643^2(kR)^2/2)$         |

### 9.3 滤波尺度

$$
R=l_{\rm factor}\cdot\frac{L}{\texttt{HII\_DIM}}=l_{\rm factor}\cdot\Delta x_{\rm low}
$$

$$
l_{\rm factor}=\Big(\frac{3}{4\pi}\Big)^{1/3}\approx0.6204\qquad(\text{等体积球半径})
$$

代码：`Constants.h` → `l_factor`

### 9.4 应用点

| 场         | 位置                            | 条件                                           |
| :--------- | :------------------------------ | :--------------------------------------------- |
| $\Psi_1$ | `InitialConditions.c:333-337` | `!PERTURB_ON_HIGH_RES` 且 `DIM != HII_DIM` |
| $\Psi_2$ | `InitialConditions.c:515-519` | 同上                                           |
| $v_{cb}$ | `InitialConditions.c:198-201` | 同上                                           |

**作用**：在点采样之前抹掉 $k\gtrsim\pi/\Delta x_{\rm low}$，防止混叠。

---

## 10. 网格重采样

$$
i'=\mathrm{round}(i\cdot r),\qquad r=\frac{N_{\rm hi}}{N_{\rm lo}}
$$

代码：`indexing.c` → `resample_index()`

- 用 `+0.5` 而非直接截断：避免系统性偏移 $-\Delta x/2$
- 取整误差：$|\delta x|\le \Delta x_{\rm hi}/2$，无偏

---

## 11. 拉格朗日体元的质量与密度演化

### 11.1 体元质量

$$
\delta\equiv\frac{\rho-\bar\rho}{\bar\rho}\ \Longrightarrow\ \rho=\bar\rho(1+\delta)
$$

$$
m(\mathbf q)=\rho(\mathbf q,z_{\rm init})\,\Delta x^3=\bar m\big[1+D_{1,\rm init}\,\delta_0(\mathbf q)\big],\qquad \bar m\equiv\bar\rho\,\Delta x^3
$$

取 $\bar m=1$（全部体元同体积，故 $\rho/\bar\rho=m/\bar m$）：

$$
\boxed{m(\mathbf q)=1+D_{1,\rm init}\,\delta_0(\mathbf q)}
$$

- 无量纲；$\langle m\rangle=1$（因 $\langle\delta_0\rangle=0$）⇒ 质量守恒的检验
- $D_{1,\rm init}\ll1$ ⇒ $m\in[0.95,1.05]$，恒正
- **加 1 是平均密度那一份**：$\delta$ 可为负，$\rho$ 与 $m$ 不可为负

### 11.2 雅可比

映射 $\mathbf x=\mathbf q+\Delta\Psi(\mathbf q)$，体积畸变

$$
J(\mathbf q)=\det\Big(\frac{\partial x_i}{\partial q_j}\Big)=\det\big(\delta_{ij}+\Delta\,\partial_j\Psi_i\big)
$$

质量守恒 $\rho\,d^3x=\rho_{\rm init}\,d^3q$ 给出

$$
\boxed{1+\delta\big(\mathbf x(\mathbf q)\big)=\frac{1+\delta_{\rm init}(\mathbf q)}{J(\mathbf q)}}
$$

**分子是流线携带的质量，分母是体积畸变**——对给定映射，此式是恒等式。

### 11.3 一阶展开与自洽检验

$$
J=1+\Delta D_1\,\nabla\cdot\Psi_1+\mathcal O(\Delta D^2),\qquad \frac1{1+\varepsilon}=1-\varepsilon+\mathcal O(\varepsilon^2)
$$

$$
1+\delta\approx\big(1+D_{\rm init}\delta_0\big)\big(1-\Delta D_1\nabla\cdot\Psi_1\big)
$$

用 $\nabla\cdot\Psi_1=-\delta_0$：

$$
1+\delta\approx1+D_{\rm init}\delta_0+\Delta D_1\delta_0=1+D_1\delta_0\quad\checkmark
$$

**一阶结果自动回到线性增长 $\delta=D_1\delta_0$。** 省掉分子（即令 $1+\delta_{\rm init}=1$）会丢掉 $D_{\rm init}\delta_0$，相对误差 $D_{\rm init}/D_1$。

### 11.4 二阶项与 2LPT 源项同源

$$
J=1+D\,\nabla\cdot\Psi+\frac{D^2}{2}\Big[(\nabla\cdot\Psi)^2-\Psi_{,ij}\Psi_{,ji}\Big]+\mathcal O(D^3)
$$

方括号内即变形张量 $A_{ij}\equiv\partial_j\Psi_i$ 的二阶不变量 $e_2$：

$$
e_2=\frac12\Big[(\operatorname{tr}A)^2-\operatorname{tr}A^2\Big]=\sum_{i>j}\big[A_{ii}A_{jj}-A_{ij}^2\big]
$$

**它正是第 7.3 节二阶泊松方程的源项。** 故 $\mathcal O(D^2)$ 不是可忽略的余项，而是 2LPT 要补的内容。

### 11.5 连续极限

$$
\rho(\mathbf x)=\sum_p m_p\,\delta^3\big(\mathbf x-\mathbf x_p(\mathbf q_p)\big)
$$

对给定映射，此式是连续性方程的**精确解**；CIC 是它的离散实现（$\sum w=1$ 保证质量守恒）。

**近似的唯一来源是 $\Psi$ 的阶数，不是搬运方式。**

---

## 12. CIC 散射

$$
\mathbf x=\mathbf q+\Delta\ \Longrightarrow\ \text{分摊到 8 个邻居}
$$

$$
w_{abc}=\Big(1-\big|\delta_x\big|\Big)\Big(1-\big|\delta_y\big|\Big)\Big(1-\big|\delta_z\big|\Big)
$$

$$
\rho_{\rm out}(\text{neighbor})\ \mathrel{+}=\ w_{abc}\cdot\big(1+D_{\rm init}\,\delta_0(\mathbf q)\big)
$$

代码：`map_mass.c:39-62` → `do_cic_interpolation()`

归一化（`map_mass.c:206-232`）：

$$
\rho\leftarrow\rho\times\frac{\texttt{HII\_TOT\_NUM\_PIXELS}}{\texttt{TOT\_NUM\_PIXELS}}
$$

---

## 13. 相对速度 $v_{cb}$（可选）

$$
\boxed{v_{cb,a}(\mathbf k)=i\,\frac{k_a}{|\mathbf k|}\sqrt{\frac{P_{vcb}(k)}{P(k)}}\ c\ \delta(\mathbf k)}
$$

代码：`InitialConditions.c:188-189`

**注意**：分母是 $k$（不是 $k^2$）——它是速度（$\mathrm{km\,s^{-1}}$），不是位移。

$$
P_{vcb}(k)=\sigma_{\rm norm}\,\Delta^2_\zeta(k)T_{vcb}^2(k)/k^3
$$

代码：`cosmology.c:350-359` → `power_in_vcb()`

模长与存储：

$$
v_{cb}(\mathbf x)=\sqrt{\sum_a v_a^2(\mathbf x)}\ \Big/\ V
$$

代码：`InitialConditions.c:222, 232-233`

---

## 14. 常数与派生量

| 量                 | 定义                                                 | 说明                 |
| :----------------- | :--------------------------------------------------- | :------------------- |
| $V$              | $L_xL_yL_z$                                        | `VOLUME`           |
| $N^3$            | $N_xN_yN_z$                                        | `TOT_NUM_PIXELS`   |
| $\Delta x$       | $L/N$                                              | 格边长               |
| $z_{\rm init}$   | 默认 300                                             | `INITIAL_REDSHIFT` |
| $D_{1,\rm init}$ | $D_1(300)\approx0.0033$                            |                      |
| $D_{2,\rm init}$ | $-\frac37D_{1,\rm init}^2\approx-4.7\times10^{-6}$ | 可忽略               |

---

## 15. 函数索引

| 函数                                       | 文件                         | 作用                                   |
| :----------------------------------------- | :--------------------------- | :------------------------------------- |
| `init_ps`                                | `cosmology.c:520+`         | 初始化 $\sigma_{\rm norm}$、CLASS 表 |
| `power_in_k`                             | `cosmology.c:279`          | $P(k)$                               |
| `power_in_vcb`                           | `cosmology.c:340`          | $P_{vcb}(k)$                         |
| `primordial_curvature_power_spectrum`    | `cosmology.c:243`          | $\Delta^2_\zeta(k)$                  |
| `transfer_function`                      | `cosmology.c`              | $T(k)$                               |
| `dicke`                                  | `cosmology.c:705`          | $D_1(z)$                             |
| `generate_complex_gaussian_random_field` | `InitialConditions.c`      | 抽样                                   |
| `sample_ic_modes`                        | `InitialConditions.c:110+` | 逐模抽样                               |
| `adj_complex_conj`                       | `InitialConditions.c:26`   | Hermitian 补全                         |
| `compute_f_gradient`                     | `InitialConditions.c:240`  | $\times ik_a/k^2$                    |
| `compute_f_laplacian`                    | `InitialConditions.c:269`  | $\times(-k_ik_j/k^2)$                |
| `compute_velocity_fields`                | `InitialConditions.c:299+` | $\Psi_1,\Psi_2$ 生成与降采样         |
| `compute_relative_velocities`            | `InitialConditions.c:157+` | $v_{cb}$                             |
| `filter_box` / `real_tophat_filter`    | `filtering.c:19, 340+`     | 滤波                                   |
| `resample_index`                         | `indexing.c`               | 重采样                                 |
| `move_grid_masses`                       | `map_mass.c:140+`          | 位移 + CIC                             |
| `do_cic_interpolation`                   | `map_mass.c:39`            | CIC 权重                               |

---

## 16. 一页速查

| 环节       | 公式                                                          | 代码                                    |
| :--------- | :------------------------------------------------------------ | :-------------------------------------- |
| 功率谱     | $P=\sigma_{\rm norm}\Delta^2_\zeta T^2/k^3$                 | `cosmology.c:294`                     |
| 抽样       | $\delta_{\mathbf k}=\sqrt{VP/2}(a+ib)$                      | `:130`                                |
| 一阶       | $\Psi_{1,a}=ik_a\delta/k^2$                                 | `:260`                                |
| 二阶源     | $\nabla^2\phi_2=\sum_{i>j}[\Psi_{ii}\Psi_{jj}-\Psi_{ij}^2]$ | `:476-477`                            |
| 二阶位移   | $\Psi_{2,a}=ik_a(\nabla^2\phi_2)/k^2$                       | `:511`                                |
| 增长因子   | $D_1(z)$；$D_2=-\frac37D_1^2$                             | `cosmology.c:705`；`map_mass.c:159` |
| 体元质量   | $m=1+D_{\rm init}\delta_0$                                  | `map_mass.c:203`                      |
| 密度演化   | $1+\delta=(1+\delta_{\rm init})/J$                          | —                                      |
| 位移       | $\mathbf x=\mathbf q+\Delta D_1\Psi_1+\Delta D_2\Psi_2$     | `map_mass.c:191-196`                  |
| 滤波       | $3(\sin kR-kR\cos kR)/(kR)^3$                               | `filtering.c:19`                      |
| 重采样     | $i'=\mathrm{round}(ir)$                                     | `indexing.c`                          |
| CIC        | $\prod(1-|\delta|)$ 八邻居                                  | `map_mass.c:39`                       |
| $v_{cb}$ | $ik_a/|k|\sqrt{P_{vcb}/P}\,c\,\delta$                       | `:188`                                |

---

## 17. 常见陷阱

| 陷阱                                                  | 后果                                        |
| :---------------------------------------------------- | :------------------------------------------ |
| 位移用 $D_1$ 而非 $\Delta D_1$                    | 高红移时误差可达 34%（$z=100$）           |
| 密度演化省掉分子 $1+\delta_{\rm init}$              | 漏掉初始对比，相对误差 $D_{\rm init}/D_1$ |
| 质量写成 $\delta_0$ 而非 $1+D_{\rm init}\delta_0$ | 空洞（$\delta_0\to-1$）出现负质量         |
| 2LPT 的 `-=` 改成 `+=`                            | 静默翻转二阶修正                            |
| 去掉 $D_2$ 的负号                                   | 同上                                        |
| 忘掉 `/VOLUME`                                      | 位移放大约 $L^3$ 倍                       |
| 忘了 top-hat 滤波就点采样                             | 小尺度功率混叠成大尺度                      |
| 用 `grid_index_general` 索引 FFTW 数组              | 逐行错位的静默错误                          |
| CIC 的 `+=` 与 OpenMP 的 `i` 切分                 | 数据竞争（位移后可跨线程）                  |
| `index` 用 `int` 而非 `index_huge`              | $N\ge1280$ 时溢出                         |
