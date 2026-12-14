# 관련 연구 확인 결과 (2026-12-14)

[references.md](references.md)의 목록을 하나씩 확인하고, 얽힘의 측정과 핵심 실험에 닿는 문헌을 더 찾은 기록입니다. 문헌 조사를 맡은 하위 에이전트가 썼고, 본문의 "제 제안", "제 해석"은 그 에이전트의 것입니다. 연구를 이끄는 쪽이 원문을 다시 읽어 대조하지는 않았습니다. 측정의 정의에 실제로 채택한 것은 [entanglement.md](entanglement.md)에 따로 적습니다.

## 0. 읽는 법과 한계

- 모든 확인은 웹 검색과 웹 페이지 읽기 도구로 했습니다. 이 도구는 페이지 전문을 작은 모델이 읽고 질문에 답해 주는 방식이라, **"본문 확인"은 "전문을 대상으로 질의해 받은 답"** 이라는 뜻입니다. 원문을 눈으로 통독한 것과 같지 않습니다. 인용 부호 안의 영어는 도구가 돌려준 짧은 직접 인용입니다.
- PDF 직접 내려받기(curl)는 이 세션의 네트워크 설정에서 막혀 있었습니다.
- 근거 수준 표기:
  - **[본문]** 논문 전문(또는 저자 공개본, 작업 논문)을 대상으로 질의
  - **[초록]** 초록이나 서지 페이지만 확인
  - **[2차]** 다른 문헌이나 기관 페이지가 전하는 내용
  - **[기억]** 이번에 확인하지 못했고 제 기억에 의존. 확인된 사실로 쓰지 마세요.
- 체계적 문헌 조사가 아닙니다. "찾지 못했다"는 "없다"가 아닙니다.

---

## 1. references.md의 문헌별 확인

### 1.1 얽힘이라는 현상

| 문헌 (확인한 서지) | 확인한 요지 | references.md와 달랐던 점 | 출처 |
|---|---|---|---|
| **NK 모형.** Weinberger (1996), "NP completeness of Kauffman's N-k model, a tuneably rugged fitness landscape", Santa Fe Institute Working Paper 96-02-003. Wright, Thompson, Zhang (2000), "The computational complexity of N-K fitness functions", IEEE Trans. Evolutionary Computation 4(4):373–379. Kaznatcheev (2013 arXiv:1308.5094; 학술지판 2019, Genetics 212(1):245–265). Weinberger (1991), Phys. Rev. A 44:6399 (존재만 확인) | [초록] Weinberger 1996: 비슷해 보이는 두 변형 중 하나는 전체 최적이 다항 시간, 다른 하나는 NP-완전. [2차: Kaznatcheev 본문, 편람 장 B2.7.2] Weinberger 1996의 NP-완전 결과는 **무작위 이웃, K≥3** (3SAT 환원). **인접 이웃**이면 동적 계획법으로 다항 시간. [초록] Wright 등 2000: 인접 모형은 N에 다항; 무작위 모형의 결정 문제는 **K>1에서 NP-완전, K=1은 다항**; i번째 성분이 i번째 비트에 의존한다는 제약을 풀면 K=1에서도 NP-완전; 임의 모형에 다항 시간 근사 알고리즘. [본문] Kaznatcheev: K≥2에서 국소 최적 찾기가 **PLS-완전** (Weighted 2SAT 환원), 단일 봉우리 지형에서도 적응 경로가 지수적으로 길 수 있음. [2차] K=0은 가법 모형이고 전체 최적 하나가 쉽게 찾아짐 | (1) "K≥2이면 NP-완전"은 **Wright 등 (2000)** (선행: Thompson & Wright 1996)의 결과입니다. Weinberger 1996은 K≥3. "Weinberger 1991, 1996"만 적으면 귀속이 틀립니다. 1991년 논문은 지형의 국소 통계에 관한 것으로 보이며 이번에 내용은 확인하지 못했습니다. (2) NP-완전은 **이웃이 무작위(임의)로 놓일 때**의 최악 경우 결과입니다. 같은 K라도 인접(띠 모양) 구조면 다항 시간입니다. 즉 **K만으로는 어려움이 정해지지 않고 얽힘 그래프의 모양이 정합니다.** (3) "국소 최적도 어렵다"의 정확한 뜻은 PLS-완전(최악 경우)이지 "보통 어렵다"가 아닙니다. (4) K는 "자기 말고 다른 K개" | https://en.wikipedia.org/wiki/NK_model , https://scholarworks.umt.edu/cs_pubs/31 , https://ideas.repec.org/p/wop/safiwp/96-02-003.html , https://arxiv.org/pdf/1308.5094 , https://www.I2M.univ-amu.fr/perso/etienne.pardoux/_media/leenkfl.pdf |
| **Simon (1962)**, "The Architecture of Complexity", Proc. American Philosophical Society 106(6):467–482 (1962-12-12) | [본문, OCR본] 준분해 가능 행렬: 큰 원소가 주대각의 정사각 부분행렬 안에 모이고 바깥은 0이거나 작음 (건물, 방, 칸막이의 열 교환 예). 두 명제: (a) 단기에는 각 부분계의 행동이 다른 부분계와 근사적으로 독립 ("the shortrun behavior of each of the component subsystems is approximately independent"), (b) 장기에는 다른 부분계에 **집계된 방식으로만** 의존 ("depends in only an aggregate way"). Simon & Ando (1961)에 근거 | 요지는 맞습니다. 덧붙일 것: 준분해 가능성은 "블록 대각"이라는 그림만이 아니라 (a), (b) 두 명제로 시험할 수 있는 정의입니다. 수치 지표(예: 블록 밖 질량의 비)는 Simon 1962에 없습니다 | https://pdodds.w3.uvm.edu/research/papers/others/1962/simon1962a.pdf |
| **Baldwin & Clark (2000)**, Design Rules, Volume 1: The Power of Modularity, MIT Press | [초록: 출판 정보 페이지] 컴퓨터 산업을 예로, 따로 설계해도 함께 동작하는 부분계로 쪼개는 모듈성이 혁신을 낳았고, 설계 규칙을 지키는 한 자유롭게 실험할 수 있었다는 주장. **책 본문은 확인하지 못했습니다.** 설계 구조 행렬이 이 계열의 도구라는 것은 MacCormack 등 (2006), Baldwin 등 (2014) 본문에서 간접 확인 | 요지는 책 소개와 어긋나지 않습니다. 다만 references.md의 출처 목록에 있는 Wharton PDF는 이 책이 아니라 **Ethiraj & Levinthal (2004), "Modularity and Innovation in Complex Systems", Management Science 50(2):159–173** 입니다. 이 논문의 결과는 우리에게 따로 쓸모가 있습니다: 실제 얽힘보다 **잘게 쪼갠 설계가 덜 쪼갠 설계보다 더 나쁨** (N=30, 참 구조 5모듈: 5모듈 0.680, 통합 0.663, 30모듈은 0.565–0.575에서 순환) [본문] | https://ideas.repec.org/b/mtp/titles/0262024667.html , https://faculty.wharton.upenn.edu/wp-content/uploads/2004/09/Modularity-and-Innovation.pdf |
| **Clarkson, Simons, Eckert (2004)**, "Predicting change propagation in complex design", J. Mechanical Design 126(5):788–797, doi:10.1115/1.1765117 | [초록] Westland Helicopters 사례 연구에 기반한 회전익기 설계의 변경 분석. 변경이 퍼질 **가능성(likelihood)과 영향(impact)** 을 예측하는 수학 모형과 시제 도구. 비싼 부분계의 변경을 피하도록 돕는 것이 목적. [2차: Eckert 등 2005, CAM 도구 문서] 위험은 "영향과 가능성의 곱", 간접 전파까지 합친 결합 위험을 계산, 경로 길이는 실무에서 3–4단계 권장 | 요지는 맞습니다. **결합 가능성과 결합 위험의 수식은 원문에서 확인하지 못했습니다** (2장 참조). 한 2차 문헌(Eckert 등 2005)은 쪽수를 765–797로 적었는데 ORO 기록의 788–797이 맞는 것으로 보입니다 | https://oro.open.ac.uk/18626 , https://core.ac.uk/download/357526096.pdf , https://camtoolkit.eng.cam.ac.uk/change-modelling/change-modelling-tutorial/analysis |
| **기능 상호작용 문제**; Dagstuhl 세미나 14281 "Feature Interactions: The Next Generation" (2014-07-06~11; Apel, Atlee, Baresi, Zave) | [초록: Dagstuhl 페이지] 한 기능의 동작이 다른 기능 때문에 바뀌는 것. 1980–90년대 통신에서 주로 연구. "it is far from being solved", "the number of potential interactions to consider is exponential in the number of features" 두 문장 모두 페이지에 있음. [2차: 위키] 정의는 references.md와 같음 | 맞습니다. 다만 "지수적"과 "해결과 거리가 멀다"의 출처는 위키가 아니라 Dagstuhl 페이지입니다 (위키 본문에는 증가율에 관한 문장이 없음) | https://dagstuhl.de/14281 , https://en.wikipedia.org/wiki/Feature_interaction_problem |
| **Kuhn, Wallace, Gallo (2004)**, "Software Fault Interactions and Implications for Software Testing", IEEE Trans. Software Engineering 30(6):418–421, doi:10.1109/TSE.2004.24 | [초록: NIST] 여러 영역의 실패 자료가 "비교적 적은 수의 조건의 조합"이 결함을 일으킴을 보이고, 모든 결함이 n개 이하 매개변수의 조합으로 드러난다면 n개 조합을 모두 시험하는 것이 사실상 전수 시험과 같다는 주장. **초록에는 숫자가 없습니다.** [2차: NIST 옛 페이지의 거울본] 누적 비율 표(1개/2개/3개/4개/5개/6개 변수): 의료 기기 66/97/99/100 (Wallace & Kuhn 2001), 브라우저 29/76/95/97/99/100, 서버 42/70/89/96/96/100 (둘 다 Kuhn & Reilly 2002), **NASA GSFC 68/93/98/100 (이 논문)**, 네트워크 보안 20/65/90/98/100 (Bell 2006), TCAS –/53/74/89/100 (Kuhn & Okun 2006, 심은 결함). 페이지의 문장: 최대 상호작용 수는 연구에 따라 "from 4 to 6". [본문: NIST SP 800-142] "6 or fewer" | (1) "관찰된 최대 6개"는 **맞지만 이 논문 자체의 새 자료(NASA)는 4에서 100%** 에 이릅니다. 6은 Kuhn & Reilly (2002)의 브라우저와 서버 자료입니다. 논문은 여러 연구를 묶어 4–6이라 합니다. (2) "대부분 한두 개"는 시스템에 따라 **53–97%** 로 크게 다릅니다 (2개 이하 누적: 의료 97, NASA 93, 브라우저 76, 서버 70, 보안 65, TCAS 53). "대부분"이라고만 쓰면 과장입니다. (3) 보장이 아니라 특정 소프트웨어들의 결함 보고에 대한 경험 규칙입니다. (4) 원문 PDF는 열지 못해 표의 숫자는 2차 출처에 의존합니다. NIST 서지 페이지 하나는 제목을 "Software Fault Complexity…"로 달리 적고 있습니다 | https://csrc.nist.gov/pubs/journal/2004/06/software-fault-interactions-and-implications-for-s/final , https://csrc.nist.rip/groups/SNS/acts/ftfi.html (비공식 거울본), https://nvlpubs.nist.gov/nistpubs/legacy/sp/nistspecialpublication800-142.pdf , https://www.nasa.gov/sites/default/files/1-4b-ivv2012kuhn.pdf |

### 1.2 여러 행위자의 협응

| 문헌 | 확인한 요지 | 달랐던 점 | 출처 |
|---|---|---|---|
| **Guestrin, Koller, Parr (2001)**, "Multiagent Planning with Factored MDPs", NIPS 14 | [본문] 협응 그래프 위의 변수 소거로 공동 행동을 고름. 비용은 "exponential in the induced width of the coordination graph". 가치 함수 근사는 선형 계획 하나로 풀고, 제약의 수는 "only exponential in the induced tree width of the cost network". 실험에서 위상이 고정되면 실행 시간이 행위자 수에 선형 | 맞습니다. "그래프의 폭"은 정확히는 **유도 폭(induced width)** 입니다 | https://proceedings.neurips.cc/paper_files/paper/2001/file/7af6266cc52234b5aa339b16695f7fc4-Paper.pdf |
| **MacAlpine & Stone (2018)**, "Overlapping Layered Learning", Artificial Intelligence 254:21–43, doi:10.1016/j.artint.2017.09.001 | [초록: 저자 페이지] 일부 행동을 독립으로 배운 뒤 겹치는 지점에서 이어 배우는 계층 학습의 확장. UT Austin Villa 2014 팀이 **19개 계층 행동**을 직렬, 병렬로 학습. RoboCup 2014 3D 시뮬레이션 리그 **무패 우승, 52득점 0실점**. 다른 로봇 몸체 4종에서도 반복 | 맞습니다. 숫자 둘 다 확인. 논문 본문(절차의 세부)은 읽지 않았습니다 | https://www.cs.utexas.edu/~pstone/Papers/bib2html/b2hd-AIJ18-MacAlpine.html |

### 1.3 같은 제품, 같은 꼴의 문제 (지표 포함, 요청 5번)

| 문헌 | 확인한 요지 | 사실성 / 제어 가능성을 잰 방식 | 달랐던 점 | 출처 |
|---|---|---|---|---|
| **Seidl, Cherukumudi, Hartnett, Carr, Lucey (2018)**, "Bhostgusters: Realtime Interactive Play Sketching with Synthesized NBA Defenses", MIT Sloan Sports Analytics Conference | [초록: Stats Perform 소개 페이지] 작전을 손으로 그리거나 기존 추적 자료를 고치면, 심층 모방 학습으로 만든 "ghost" 수비가 반응하는 장면을 만듦. 사용자가 상대 팀과 경기 맥락을 바꿔 시험하고 "expected points"를 높이도록 그림을 다듬을 수 있음 | **확인하지 못했습니다.** 소개 페이지에는 사실성 지표나 사용자 연구가 없고, 기대 득점은 평가 지표가 아니라 사용자가 최적화하는 값으로 언급됩니다 | "스타일러스"와 실시간 성능의 세부는 소개 페이지에 없습니다. Sloan 페이지는 초록이 비어 있고 PDF는 열지 못했습니다. references.md의 "수비의 사실성에 초점" 추정도 **미확인** 그대로입니다 | https://www.statsperform.com/resource/realtime-interactive-play-sketching-with-synthesised-nba-defences-sloan |
| **Le, Carr, Yue, Lucey (2017)**, "Data-Driven Ghosting using Deep Imitation Learning", MIT Sloan Sports Analytics Conference (2017-03) | [초록] 프로 축구 한 시즌의 추적 자료로 심층 모방 학습. 수작업 표지가 거의 필요 없음. 리그 평균 모형이 "이 상황에서 리그 평균이라면 어떻게 움직였을까"에 답하고, 한 팀 자료로 미세 조정하면 그 팀의 방식을 추정 | 초록에는 지표가 없습니다 (본문 미확인) | 요지는 맞습니다. 팀별 미세 조정이 있다는 점을 덧붙일 만합니다 | https://authors.library.caltech.edu/records/74xh3-ysx85 |
| **Le, Yue, Carr, Lucey (2017)**, "Coordinated Multi-Agent Imitation Learning", ICML 2017 (PMLR 70) | [본문] 역할 배정을 숨은 구조(HMM, 확률적 변분 추론)로 추정해 선수를 일관되게 색인하고 역할별 정책(축구는 LSTM)을 학습. 유럽 리그 45경기, 약 7,500개 궤적 묶음, 약 130만 프레임 | 사실성: 굴린 위치와 실제 위치의 **평균 거리(미터)**. 포식자-먹이 실험: 실패율과 포획까지의 걸음 수 (협응 모형 약 8%/22걸음, 비구조 약 70%/42걸음) | 맞습니다. 다만 references.md 출처의 arXiv 1703.03121은 Ghosting이 아니라 **이 논문**입니다 | https://arxiv.org/pdf/1703.03121 |
| **Schmid, Blauberger, Lames (2021)**, "Simulating Defensive Trajectories in American Football for Predicting League Average Defensive Movements", Frontiers in Sports and Active Living 3:669845, doi:10.3389/fspor.2021.669845 | [본문] NFL Big Data Bowl 2021 자료(2019 정규 시즌). **패스 플레이만**, 스냅부터 전진 패스까지, 수비수 7명. 수비 7명과 공격 6명이 추적된 플레이만 남겨 9,199개. Le 등 (2017)의 다중 행위자 모방 학습(2층 LSTM, DAgger, GMM+HMM 역할 배정). 팀별 전략은 다루지 않음 | 사실성: (1) 굴림 오차(시점별 평균 절대 오차; 단순 방식은 약 10m까지 벌어지고 DAgger는 약 2m), (2) 별도의 **패스 성공 확률 모형**(정확도 81.6%, AUROC 0.746)으로 유령과 실제를 비교 (던지는 시점 상관 R=0.545). 제어 가능성은 재지 않음. EPA나 야드는 쓰지 않음 | 요지는 맞습니다. 범위가 **패스 수비, 던지기 전까지**라는 제한을 적어야 합니다. 저자와 정식 제목을 채웁니다 | https://pmc.ncbi.nlm.nih.gov/articles/PMC8353517 |
| **Montali 등 (2023)**, "The Waymo Open Sim Agents Challenge", NeurIPS 2023 Datasets and Benchmarks, arXiv:2305.12032 | [본문] 과제: 10Hz, 과거 1.1초(11개 관측)를 보고 미래 8초(80걸음)를 **32번** 굴림. 장면당 행위자 최대 128. 자기회귀 폐루프, AV 정책과 환경 모형으로 분해 가능해야 함 | **사실성만** 잽니다. 성분 지표 9개: 운동학(선속도, 선가속도, 각속도, 각가속도), 상호작용(가장 가까운 물체까지 거리, 충돌, 충돌까지 시간), 지도(도로 경계까지 거리, 도로 이탈). 성분마다 32개 표본으로 **히스토그램**을 만들어(라플라스 평활, 의사 계수 0.1) **실제 기록값의 음의 로그 가능도**를 계산하고, 시점 평균 뒤 exp(−NLL)로 (0,1] 점수화. 종합 = 성분의 가중 평균(충돌과 도로 이탈은 가중치 2배). minADE는 참고용이며 종합에 들어가지 않음. 기록 자체를 넣은 상한이 0.722. **제어 가능성과 인과는 다루지 않음** | 요지는 맞습니다. "사실성"이 **분포 일치(표본으로 만든 분포 아래 실제값의 가능도)** 로 정의된다는 점, 제어 가능성 지표가 없다는 점을 적어 둘 만합니다. 2024년 이후 대회의 지표 변경은 확인하지 않았습니다 | https://arxiv.org/pdf/2305.12032 |
| **Zhong 등 (2022)**, "Guided Conditional Diffusion for Controllable Traffic Simulation" (CTG), arXiv:2210.17366 (게재처는 ICRA 2023으로 기억, [기억]) | [본문, arXiv v1] 규칙을 **신호 시제 논리(STL)** 로 쓰고, 식의 강건도(robustness)를 확산 표집의 유도 목적으로 씀. nuScenes, 검증 장면 100개, 20초 폐루프 굴림, 2Hz 재계획 | **규칙 준수** = 규칙별 위반량(행위자와 장면 평균): 속도 제한은 Σ max(0, v − 제한), 목표 속도는 Σ \|v − v_목표\|, 충돌 금지는 임계 거리 안의 쌍 수, 도로 이탈 금지는 이탈 임계 안의 차량 수, 목표 지점은 최소 거리의 합, 정지 표지는 정지 구역 안 최소 속도의 합. **사실성 이탈** = 종방향 가속도, 횡방향 가속도, 저크의 정규화 히스토그램 사이 **Wasserstein 거리**의 평균 (BITS를 따름). **실패율** = 충돌이나 도로 이탈에 관여한 행위자 비율. 결론: 규칙 준수와 사실성은 서로 깎이며 CTG가 더 나은 균형 | 요지는 맞습니다. "의도 충실도"에 해당하는 것이 **규칙별 연속 위반량**으로 정의된다는 점이 우리에게 직접 쓸모 있습니다. 논문 안에 목표 지점 설정(15초와 10초)의 불일치가 있습니다 | https://arxiv.org/pdf/2210.17366 |

### 1.4 사실성과 의도 충실도의 관계 (요청 6번)

| 문헌 | 확인한 요지 | 달랐던 점 | 출처 |
|---|---|---|---|
| **Bareinboim, Correa, Ibeling, Icard (2021/2022)**, "On Pearl's Hierarchy and the Foundations of Causal Inference", Geffner, Dechter, Halpern (eds.), Probabilistic and Causal Inference: The Works of Judea Pearl, ACM, 27장 | [본문, 앞 10만 자] 정리 27.1 (인과 위계 정리): SCM의 (L3 동치류의 적절한 부호화) 위의 르베그 측도에 대해, **위계의 붕괴가 일어나는 SCM의 부분집합은 측도 0**. "붕괴"의 정의: M*에 대해 층 j가 층 i로 붕괴한다 = 모든 SCM M에 대해 M*와 M이 층 i에서 일치하면 층 j에서도 일치. 따름정리 27.1: 층 i의 질문에 답하려면 층 i 이상의 지식이 필요 ("no causes-in, no causes-out"). 인과 베이즈망 같은 가정이 있으면 일부 개입 분포는 관찰 분포에서 식별됨 | "관찰 자료만으로는 개입의 결과가 거의 언제나 정해지지 않는다"는 **방향은 맞지만 세 가지를 고쳐야 정확합니다.** (1) "거의 언제나"는 SCM 공간에서의 측도론적 뜻(예외 집합이 측도 0). (2) 정리가 말하는 것은 층의 붕괴가 없다는 것, 곧 **관찰 층에서 일치하지만 개입 층의 어떤 질의에서 어긋나는 다른 모형이 있다**는 것이지, 모든 개입 질의가 미결정이라는 뜻이 아닙니다. (3) **추가 인과 가정이 없을 때**의 진술입니다. 권하는 요약: "인과 구조에 대한 가정 없이는, 거의 모든 생성 모형에 대해 관찰 분포가 개입 분포 전체를 정하지 못한다." | https://ftp.cs.ucla.edu/pub/stat_ser/bareinboim-etal-ch27-acm-2021.pdf |

우리 연구에 옮길 때의 주의: 이 정리는 "야드 분포(관찰 층)에 맞춘 것만으로는 새 부품을 넣는 개입에 대한 반응이 정해지지 않는다"는 주장의 **동기**가 됩니다. 다만 우리 시뮬레이터에 정리를 그대로 적용한 것은 아니고 유비입니다 (제 해석).

### 1.5 references.md의 "찾지 못한 것"

두 항목(만드는 방식별로 얽힘이 어휘 크기에 따라 어떻게 늘어나는지 잰 연구, 코치가 그린 작전에 대해 "의도대로인가"를 개입 시험으로 명세한 연구) 모두 이번에도 찾지 못했습니다. 따로 깊이 찾지는 않았습니다.

---

## 2. 추가로 찾은 문헌

### 2.1 "함께 맞추면 서로의 오차를 메운다" (요청 2번)

| 문헌 | 확인한 요지 | 출처 |
|---|---|---|
| **Beven (2006)**, "A manifesto for the equifinality thesis", J. Hydrology (인쇄 전 판은 2005, doi:10.1016/j.jhydrol.2005.07.007; 권호 320(1–2):18–36은 [기억]) | [본문, 인쇄 전 판] 등결과성 = 쉽게 기각할 수 없는 받아들일 만한 표현이 많다는 것. 5절 "compensation of uncertainty": 보정된 매개변수 값이 서로 다른 종류의 오차를 메울 수 있음. 9절: 보정에서 받아들인 모형이 예측에서도 받아들일 만하다고 **가정해야** 하지만 보장되지 않음. 7절: 분포형, 다중 관측이 "도움이 되어야" 하지만 강우-유출에서는 등결과성을 "별로" 없애지 못했다고 보고. 2절: 복잡성을 더하면 매개변수가 늘어 과매개변수화와 등결과성이 커짐 | https://mechanism.ucsd.edu/bill/ModelsAndPrediction/papers/beven.ManifestoJH.pdf |
| **Kirchner (2006)**, "Getting the right answers for the right reasons", Water Resources Research 42, W03S04, doi:10.1029/2005WR004362 | [본문] 과매개변수 모형은 여러 매개변수 묶음이 보정 자료에 거의 같게 맞지만 **조건이 바뀌면 다르게 예측**. "Parameter tuning makes models more flexible, and thus makes their behavior less dependent on their structure." 권고: 다른 조건의 자료로 하는 차등 분할 표본 시험, 추적자 같은 다른 관측으로 시험, 조작 실험 | https://scispace.com/pdf/getting-the-right-answers-for-the-right-reasons-linking-3sdguqy406.pdf |
| **Hrachowitz 등 (2014)**, "Process consistency in models", Water Resources Research 50(9):7445–7469, doi:10.1002/2014WR015484 | [초록] 네 목적 함수로 보정한 단순 모형은 유량은 잘 맞추지만 수문 서명(내부 일관성)을 재현하지 못함. 복잡도가 다른 **11개 모형**에 전문 지식 기반 사전 제약을 붙이면 보정 적합은 비슷한데, 가장 복잡한 제약 모형이 **독립 검증 기간에 더 잘 예측**하고 모든 서명을 더 잘 재현 | https://scispace.com/pdf/process-consistency-in-models-the-importance-of-system-3p003uzl9y.pdf , https://research.tudelft.nl/en/publications/process-consistency-in-models-the-importance-of-system-signatures |
| **Heuer, Mohajerani, Casper (2025)**, HESS 29(15):3503–3525 | [본문] 과정별 단계 보정(증발산, 지하수, 유출 양상, 첨두 유량 순서). 보정 NSE 0.87, 검증 0.78. **유량만 쓰는 동시 보정과 직접 비교는 하지 않음** (이점은 주장일 뿐 정량화되지 않음), 유역 하나 | https://hess.copernicus.org/articles/29/3503/2025/ |
| **Hourdin 등 (2017)**, "The art and science of climate model tuning", BAMS 98(3):589–602, doi:10.1175/BAMS-D-15-00135.1 | [본문, 저자 공개본] 조율은 모형의 결함을 메우는 "an error compensation process rather than … model calibration"이 될 수 있음(과조율). 세 층위: 매개변수화 조율(단일 기둥 모형), 성분 조율(대기, 해양, 지면을 따로), 결합 뒤의 체계 조율. **"Improving one part of the model may then make the skill relative to observations worse."** 앞선 조율이 강할수록 개선의 이득을 보이기 어렵고 다시 조율하기도 어려움. 일부 지표에만 맞추면 "right for the wrong reasons". 권고: 조율 대상과 절차의 문서화, 조율만 다른 판본 둘 이상 | https://core.ac.uk/download/78077534.pdf |
| **Mauritsen 등 (2012)**, "Tuning the climate of a global model", JAMES 4, doi:10.1029/2012MS000154 (저자 전체 명단과 논문 번호 M00A01은 [기억]) | [초록] MPI-ESM의 조율 실무(복사 균형 닫기, 전구 평균 기온). 매개변수 선택이 모호하며, 모두 그럴듯한 **조율본 셋**을 비교. **조율이 기후 민감도에 준 영향은 예상보다 작았음.** 초록에는 "상쇄 오차"라는 말이 없습니다 | https://ui.adsabs.harvard.edu/abs/2012JAMES...4.0A01M |
| **Golaz, Horowitz, Levy (2013)**, "Cloud tuning in a coupled climate model: Impact on 20th century warming", Geophysical Research Letters, doi:10.1002/grl.50232 | [2차: GFDL 연구 요약] CM3의 구름 매개변수만 달리한 세 구성이 현재 기후(1981–2000)와 복사 균형은 **거의 구별되지 않는데**, 1860–2005 온난화는 **0.22°C, 0.57°C, 거의 0** 으로 갈림 (관측 0.53–0.59°C). 에어로졸 간접 효과는 최대 1.2 W/m² 차이 | https://www.gfdl.noaa.gov/?p=948 |
| **Schmidt 등 (2017)**, "Practice and philosophy of climate model tuning across six US modeling centers", GMD 10:3207–3223 | [본문, 원고판] 성분 수준 조율은 빠르지만 **결합하면 유지되지 않을 수 있음**. NCAR: 대기와 해양을 따로 조율한 뒤 결합 상태에서 다시 조율. **NCAR CAM6의 더 발전된 대류 방식이 처음에는 ENSO를 나쁘게 했고 조율 뒤 회복.** NCEP: 경계층 변경이 결합 실행에서 층운 과다를 낳아 되돌림. 창발 성질(ENSO, 기후 민감도)은 조율하지 않고 감시. "compensating errors"라는 문구는 이 원고에 없음 | https://gmd.copernicus.org/preprints/gmd-2017-30/gmd-2017-30-manuscript-version4.pdf |
| **Dommenget & Rezny (2018)**, "A Caveat Note on Tuning in the Development of Coupled Climate Models", JAMES 10(1):78–97 | [초록] 단순 모형 GREB의 섭동 물리 앙상블 실험. 조율은 과거 기후와의 일치는 높이지만 **참 물리에 가까워지지 않고 미래 전망도 뜻있게 나아지지 않으며, 부분 모형 사이에 인위적인 상쇄 오차를 만들어 이후 개발을 방해.** 플럭스 보정이 대체로 낫고 그런 얽힘을 만들지 않음. 저자 스스로 예비 연구라고 함. 숫자는 초록에 없음 (본문 미확인) | https://research.monash.edu/en/publications/a-caveat-note-on-tuning-in-the-development-of-coupled-climate-mod/ , https://meetingorganizer.copernicus.org/EGU2016/EGU2016-2203.pdf |
| **Couvreux 등 (2021)** I, **Hourdin 등 (2021)** II, "Process-based climate model development harnessing machine learning", JAMES (II의 doi:10.1029/2020MS002225) | I [초록]: 단일 기둥 모의와 LES를 과정 수준에서 비교해, 가우스 과정으로 기준과 양립하는 매개변수 영역을 찾고 3D 조율의 탐색 범위를 줄임. 보정 부족과 구조 한계를 가름. II [본문, 앞 10만 자]: 과정 수준에서 3개 매개변수는 공간의 0.56%, 9개는 약 0.02–0.03%만 남김. 그 안에서 3D 복사 지표로 조율. **과정 수준 제약만으로도 3D 결과가 비슷**했다고 하지만, 9개 조율이 3D 복사 일치를 뜻있게 높이지는 못했고, 결합 실행은 손 조정이 필요했으며 남극 주변 온난 편차는 커짐. 거친 격자에서는 **남는 영역이 비어 구조 오차가 드러남.** 조율하지 않은 상층운과의 상쇄 오차 가능성을 저자가 인정. 전구 지표만으로 조율한 모형과의 직접 대조는 읽은 범위에서 찾지 못함 | https://doaj.org/article/5c6eea312f284b8995d3a6bb583117e3 , https://web.lmd.jussieu.fr/~nvillefranque/pub/papers/hourdin_process_2020.pdf |
| **Santanello 등 (2013)**, "Impact of Land Model Calibration on Coupled Land-Atmosphere Prediction", J. Hydrometeorology (제출본을 읽음; 권호 미확인) | [본문, 제출본] 지면 모형을 **따로(오프라인)** 자기 관측(플럭스)에 보정한 뒤 결합 예보에 씀. 건조 사례에서는 결합 예보의 2m 기온과 습도 RMSE가 15–26% 개선, 습윤 사례에서는 이득이 거의 없거나 악화. 스핀업만 보정한 경우가 오차 통계는 가장 좋았지만 "for the wrong reasons"(플럭스 과보상). **스핀업과 결합 실행의 매개변수 일관성이 결정적.** 결합 상태 보정은 하지 않음 | https://ntrs.nasa.gov/api/citations/20120015684/downloads/20120015684.pdf |
| **Liu, Bayarri, Berger (2009)**, "Modularization in Bayesian analysis, with emphasis on analysis of computer models", Bayesian Analysis 4(1):119–150, doi:10.1214/09-BA404 | [본문, 2008년 원고판] 모듈화 = 베이즈 계산에서 모듈을 "적어도 부분적으로 따로" 두는 것. 이유: 좋은 모듈이 **의심스러운 모듈에 부당하게 끌려가지 않게**, 모듈 사이 매개변수의 교락이 오염을 일으키므로, 계산상의 필요. 예: 에뮬레이터를 계산기 실행만으로 만들면 모형과 현실의 불일치가 섞이지 않음(완전 베이즈는 둘을 교락). 주의: 베이즈 정합성이라는 자동 보증이 없고 **분산을 과소 추정할 수 있음** | https://scispace.com/pdf/modularization-in-bayesian-analysis-with-emphasis-on-1a6uh7solw.pdf , https://www.doi.org/10.1214/09-BA404 |
| **Jacob, Murray, Holmes, Robert (2017)**, "Better together? Statistical learning in models made of modules", arXiv:1708.08719 | [본문, 앞 10만 자] 완전 사후 분포 대 **절단(cut) 분포** π_cut(θ1,θ2) = π(θ1 \| Y1) π(θ2 \| θ1, Y2). "misspecification of any module can contaminate the estimate and update of others, often in unpredictable ways." 모든 모듈이 옳으면 완전 모형이 최적. 로그 점수 규칙에 기반한 **예측 성능으로 모듈식과 완전 방식 중에 고르는** 결정 이론적 기준 제안. 예 4개 | https://ar5iv.arxiv.org/html/1708.08719 |
| **Brynjarsdóttir & O'Hagan (2014)**, "Learning about physical parameters: the importance of model discrepancy", Inverse Problems 30:114007 | [초록] 모형과 현실의 불일치를 무시하면 매개변수 추정과 예측이 **편향되고 과신**. 불일치 항은 보정 매개변수와 교락되어 좋은 사전 지식만이 둘을 가름. 불일치를 넣으면 자료 범위 안의 예측은 맞지만, 참 매개변수를 되찾으려면 불일치에 대한 현실적 사전 분포가 필요 | https://tonyohagan.co.uk/academic/abs/simmach.html |
| **Gutenkunst 등 (2007)**, "Universally sloppy parameter sensitivities in systems biology models", PLoS Comput. Biol. 3(10):e189 | [본문] 17개 모형에서 로그 매개변수에 대한 비용 헤시안의 고유값이 **10^6배 넘게** 로그상 거의 고르게 퍼짐. 뻣뻣한 고유벡터는 여러 매개변수를 섞음(단일 매개변수 축과 정렬되는 축이 거의 없음). 사례(Brown 등, 매개변수 48개, 자료 68점): 집합 적합에서 모든 매개변수의 95% 구간이 50배 넘게 넓지만 **예측은 좁음**. 반대로 직접 측정으로 같은 예측 정밀도를 얻으려면 관련 24개를 모두 ±25%로 재야 하고, **하나라도 1000배 불확실하면 예측이 쓸모없어짐**. 한계: 국소 2차 근사, 예측 분석은 모형 하나 | https://pmc.ncbi.nlm.nih.gov/articles/PMC2000971 |
| **Sculley 등 (2015)**, "Hidden Technical Debt in Machine Learning Systems", NIPS 28 | [본문] 얽힘: **CACE, "Changing Anything Changes Everything"**. 특징을 더하거나 빼면 나머지의 쓰임이 바뀜. 보정 연쇄(correction cascades)는 "improvement deadlock", 곧 한 성분을 고치면 체계가 나빠지는 상태를 낳음. 앙상블은 성분 오차의 무상관에 기대므로 한 성분의 개선이 체계 정확도를 낮출 수 있음. **얽힘의 지표는 제시하지 않음** | https://proceedings.neurips.cc/paper/2015/file/86df7dcfd896fcaf2674f757a2463eba-Paper.pdf |
| **Yosinski, Clune, Bengio, Lipson (2014)**, "How transferable are features in deep neural networks?", arXiv:1411.1792 (NIPS 2014) | [본문] 함께 훈련된 층들 사이에 **"fragile co-adapted features"**: 같은 과제에서 아래층을 얼리고 위층만 다시 배우면 중간 층(특히 4, 5층)에서 성능이 떨어짐. 전체를 미세 조정하면 회복 | https://ar5iv.arxiv.org/html/1411.1792 |
| **Balakrishna, Ben-Akiva, Koutsopoulos, Toledo (2004)**, "Traffic Simulation Model Calibration Framework using Aggregate Data", TRISTAN V | [본문] 교통 미시 시뮬레이터의 2단계: (1) 개별 행동 모형을 **비집계 자료(궤적 등)로 따로 추정**, (2) 시뮬레이터 전체를 집계 자료로 보정, 이것이 "ensures that the interactions between the individual models within the simulator are captured correctly". 목적 함수가 **사전 추정값에서 벗어나는 것을 벌점**으로 묶음 | https://www.academia.edu/21916587/Traffic_Simulation_Model_Calibration_Framework_using_Aggregate_Data |
| **Eweis-Labolle 등 (2025)**, "Should We Simultaneously Calibrate Multiple Computer Models?", arXiv:2505.18176 | [초록] 여러 계산 모형의 동시 보정은 예측 정확도를 높일 수 있으나 고차원 입력 공간에서 **식별 불가능성**에 빠지기 쉬움 | https://arxiv.org/abs/2505.18176 |
| (약한 근거) **Ren (2026)**, "Silent Degeneracy in Agent-Based Models", arXiv 사전 공개본 | [초록] 행위자 기반 모형에서 결함들이 서로 상쇄해 그럴듯한 출력을 내는 사례 6건. 상쇄하던 결함 하나를 고치면 출력이 나빠짐(기업 수 약 147에서 약 2). **단독 저자의 심사 전 원고**이고, 식별 번호와 제출일 표기가 서로 맞지 않아 보여 무게를 두지 않습니다 | https://arxiv.org/abs/2612.15494 |
| (약한 근거) **Baral (2026)**, "Marginal Calibration Does Not Compose", arXiv 사전 공개본 | [초록] 모듈별로는 불확실성이 잘 보정되어 있어도 오차의 상관 때문에 합성하면 보정이 깨짐(로봇 항법 모의). 심사 전 원고 | https://arxiv.org/abs/2609.23731 |

### 2.2 얽힘을 재는 방법의 선례 (요청 3번)

| 문헌 | 확인한 정의 | 출처 |
|---|---|---|
| **MacCormack, Rusnak, Baldwin (2006)**, "Exploring the structure of complex software designs", Management Science 52(7):1015–1030 | [본문, HBS 작업 논문 05-016] 단위는 소스 파일, 의존은 함수 호출(방향 있음). **가시성 행렬 V = Σ_{n=0..N} M^n 을 0/1로 만든 것** (n=0 포함, 자기 자신은 보임). fan-out 가시성 = V의 행 합/N, fan-in 가시성 = 열 합/N. **전파 비용 = V의 밀도 = ΣV_ij / N²**, 뜻: 한 원소를 바꿀 때 평균적으로 영향받을 수 있는 원소의 비율. 군집 비용: 같은 군집 안 의존은 d·n^λ, 군집 사이는 d·N^λ, 수직 버스 위는 d (λ=2). 수치: Mozilla 재설계 전 17.35%, 후 2.78%; Linux 5.82% (같은 작업 논문 본문에는 5.16%라는 다른 값도 있음) | https://www.hbs.edu/ris/Publication%20Files/05-016.pdf |
| **Baldwin, MacCormack, Rusnak (2014)**, "Hidden structure", Research Policy 43(8):1381–1397 | [본문, 저자 공개본] VFI_i = V의 열 합(i에 직간접으로 의존하는 원소 수), VFO_i = 행 합. PC = ΣVFI/N² = ΣVFO/N². 순환군 = VFI와 VFO가 같은 원소들, **Core = 가장 큰 순환군**. 나머지 분류: Shared(VFI ≥ Core, VFO < Core), Control(VFI < Core, VFO ≥ Core), Peripheral(둘 다 작음). 1,286개 배포판 중 67%가 core-periphery, Core의 평균 크기는 파일의 16% | https://dash.harvard.edu/bitstream/handle/1/10646422/baldwin%2cmaccormack%2crusnak_hidden-structure.pdf?sequence=3 |
| **Sosa, Eppinger, Rowles (2007)**, "A network approach to define modularity of components in complex products", J. Mechanical Design 129(11):1118–1129 | [본문] 부품별 모듈성(1이면 완전 모듈). 차수: M(ID)_i = 1 − Σ_{j≠i} x_ij / (x_max (n−1)), M(OD)_i는 x_ji로. 거리: M(IT)_i = Σ_{j≠i} d(i,j) / (n(n−1)) (끊긴 쌍은 거리 n). 다리: M(B)_i = 1 − [Σ_{a,b≠i} nd_ab(i)/nd_ab] / ((n−1)(n−2)). 항공기 엔진(부품 54개, 의존 5종)에 적용, 재설계와의 관계는 R²=0.25 수준 | https://dspace.mit.edu/bitstream/1721.1/86960/1/Eppinger_A%20network.pdf |
| **Clarkson 등 (2004)** 변경 예측법(CPM) | 직접 가능성 l과 직접 영향 i를 DSM의 칸에 두고, 위험 = 가능성 × 영향, 간접 경로를 합쳐 결합 위험을 계산한다는 것까지 [초록, 2차]로 확인. **결합 수식은 미확인.** [기억]으로는 경로 위는 곱(And), 경로 사이는 1 − ∏(1 − ·)(Or), 결합 위험 R_{b,a} = 1 − ∏_u (1 − σ_{u,a} · l_{b,u} · i_{b,u}) (σ_{u,a}는 a에서 u까지의 결합 가능성) | https://oro.open.ac.uk/18626 |
| **Giffin 등 (2009)**, "Change propagation analysis in complex technical systems", J. Mechanical Design 131(8):081001 | [초록] 8년간 변경 요청 41,500건, 46개 영역. 실제로 구현된 것은 48.2%. **정규화 변경 전파 지수**가 영역을 −1(흡수자)에서 +1(증폭자)에 놓음. 수식은 초록에 없음 ([기억]: (나가는 변경 − 들어오는 변경)/(둘의 합)) | https://oro.open.ac.uk/23384 |
| **Chidamber & Kemerer (1994)**, IEEE TSE 20(6):476–493 | [2차: 강의 노트] CBO = 한 클래스가 참조하는 다른 클래스의 수(같은 클래스는 한 번만 셈). RFC = 자기 메서드 수 + 호출하는 원격 메서드 수 | https://eli.sdsu.edu/courses/spring97/cs696/notes/metrics/metrics.html |
| **Zimmermann, Weißgerber, Diehl, Zeller (2004)**, "Mining version histories to guide software changes", ICSE 2004 | [본문] 함께 바뀜(co-change)의 규칙 x1 ⇒ x2: **지지도 supp = frq(T, x1 ∪ x2)** (함께 바뀐 트랜잭션 수, 비율 아님), **신뢰도 conf = frq(T, x1 ∪ x2) / frq(T, x1)**. 예: 8번 중 7번 함께 바뀌면 지지도 7, 신뢰도 0.875. 파일 수준에서 재현율 26%, 정밀도 30%, 상위 3개 안 적중 70% | https://www.st.uni-trier.de/diehl/pubs/icse04.pdf |
| **Sobol 지수** (Sobol 1993/2001; Homma & Saltelli 1996; Saltelli 등 2010) | [본문: Iooss & Lemaître 2014 개관] Var(Y) = Σ D_i + Σ D_ij + …, D_i = Var[E(Y\|X_i)], **S_i = D_i / Var(Y)**, **ST_i = i를 포함하는 모든 항의 합** (= 1 − Var(E[Y\|X_~i])/Var(Y), 이 꼴은 표준이지만 이번에 읽은 쪽에서는 식이 깨져 있었음). 입력이 독립이라는 가정. 추정 비용 N(d+2)회 실행 [2차: 위키]. 다중 출력은 출력마다 따로 계산하는 것이 기본. 입력 **묶음**에 대한 지수는 읽은 개관에 식이 없었음 | https://arxiv.org/pdf/1404.2405 , https://en.wikipedia.org/wiki/Variance-based_sensitivity_analysis |
| **Morris (1991)** 기본 효과법; Campolongo 등 (2007) | [본문: 같은 개관] E_j^(i) = [f(X^(i) + Δe_j) − f(X^(i))] / Δ, μ*_j = 평균 \|E_j\|, σ_j = E_j의 표준편차. **σ가 크면 비선형이거나 다른 입력과 상호작용.** 비용 r(k+1)회, r은 4–10 | https://arxiv.org/pdf/1404.2405 |
| **Cormier, Milani Fard, Canini, Gupta (2016)**, "Launch and Iterate: Reducing Prediction Churn", NIPS 2016 | [본문] **churn C(f1,f2) = E[1{f1(X)·f2(X) < 0}]**, 두 모형의 예측이 갈리는 비율(정답 표지 불필요). 승패비는 갈린 것 중 새 모형이 맞은 것 대 틀린 것. **불필요한 churn** = 순 개선에 기여하지 않고 상쇄되는 변화 | https://papers.nips.cc/paper_files/paper/2016/file/5d616dd38211ebb5d6ec52986674b6e4-Paper.pdf |
| **Yan 등 (2020/2021)**, "Positive-Congruent Training: Towards Regression-Free Model Updates", arXiv:2011.09161 | [본문] 음의 뒤집힘 = 옛 모형은 맞고 새 모형은 틀린 표본. **NFR = (1/N) Σ 1(ŷ_new ≠ y ∧ ŷ_old = y)**. 상대 NFR = NFR / ((1 − ER_old)·ER_new). 오류율을 낮추는 것은 NFR을 낮추는 데 필요하지도 충분하지도 않음 | https://ar5iv.labs.arxiv.org/html/2011.09161 |
| **Lopez-Paz & Ranzato (2017)**, "Gradient Episodic Memory for Continual Learning", NIPS 2017 | [본문] R_{i,j} = 과제 i까지 배운 뒤 과제 j의 성능. **BWT = (1/(T−1)) Σ_{i=1..T−1} (R_{T,i} − R_{i,i})**, 음수면 나중 학습이 앞선 과제를 망침 | https://ar5iv.labs.arxiv.org/html/1706.08840 |

### 2.3 조합 시험의 시험 수 (요청 4번)

| 문헌 | 확인한 결과 | 출처 |
|---|---|---|
| **Kuhn, Kacker, Lei (2010)**, NIST SP 800-142, Practical Combinatorial Testing | [본문] 2.1.2절: t-방향 조합 시험의 수는 **v^t · log n 에 비례** (n = 매개변수 수, v = 값의 수). NIST 발표 자료도 같은 식을 주며 "n에 로그, t에 지수" | https://nvlpubs.nist.gov/nistpubs/legacy/sp/nistspecialpublication800-142.pdf , https://csrc.nist.gov/CSRC/media/Projects/cyber-supply-chain-risk-management/documents/SSCA/Fall_2019/WedAM2.2_kuhn.pdf |
| **Sarkar & Colbourn**, "Upper bounds on the size of covering arrays", arXiv:1603.07809 (학술지는 SIAM J. Discrete Math. 2017로 기억, [기억]) | [본문] CA(N; t, k, v): N×k 배열, 어느 t개 열을 골라도 v^t개 조합이 모두 행으로 나옴. CAN(t,k,v) = 최소 N. **t와 v가 고정이면 CAN = Θ(log k)** (하한: 열이 모두 달라야 함; 상한: 확률적 논증). Stein–Lovász–Johnson: CAN ≤ (log C(k,t) + t log v) / log(v^t/(v^t−1)). Godbole–Skipper–Sunley: limsup CAN/log k ≤ (t−1) / log(v^t/(v^t−1)). 이 논문의 개선: CAN ≤ [log C(k,t) + t log v + log log(v^t/(v^t−1)) + 1] / log(v^t/(v^t−1)). t=2, v=2는 정확히 알려짐 (Katona; Kleitman & Spencer): k ≤ C(N−1, ⌈N/2⌉)인 최소 N. t=2: CAN(2,k,v) = (v/2) log k (1+o(1)) (Gargano, Körner, Vaccaro). **t>2의 앞 계수는 정확히 모름** | https://www.arxiv.org/pdf/1603.07809 |

---

## 3. 우리 연구에 주는 것

### (가) 세 측정의 정의에 쓸 수 있는 구체적 정의와 수식

아래에서 "출처의 정의"와 "우리 쪽으로 옮긴 것(제 제안)"을 구분해 적습니다. 옮긴 것은 선행 연구가 그대로 한 것이 아닙니다.

**구조 (누가 무엇을 읽고 쓰는가)**

1. 표에서 의존 행렬로 (제 제안). 부품 P개, 상태 변수 S개에 대해 읽기 표 R ∈ {0,1}^{P×S}, 쓰기 표 W ∈ {0,1}^{P×S}. 직접 의존 A_ij = 1 ⇔ 어떤 s에 대해 R_is = 1이고 W_js = 1 (i가 j가 쓰는 상태를 읽음, i ≠ j). 쓰기 충돌 C_ij = 1 ⇔ 어떤 s에 대해 W_is = W_js = 1.
2. 부품 하나가 얽힌 수 (NK의 K에 해당): K_i = Σ_{j≠i} A_ij (i에 영향을 주는 다른 부품 수). 반대 방향 Σ_{j≠i} A_ji 도 같이 보고합니다. Sosa 등의 정규화 M(ID)_i = 1 − K_i/(n−1) 을 쓰면 크기가 다른 엔진끼리 비교할 수 있습니다.
3. 간접 포함 (MacCormack 2006; Baldwin 2014의 정의 그대로): V = [Σ_{n=0..P} A^n > 0], VFO_i = Σ_j V_ij, VFI_j = Σ_i V_ij, **전파 비용 PC = Σ_ij V_ij / P²**. 대각을 포함하므로 최솟값은 1/P.
4. 순환 묶음: VFI와 VFO가 같은 부품들의 최대 집합(Core)의 크기. "가두어졌는가"의 직접 지표로 쓸 수 있습니다.
5. **K만 보고하지 말 것.** NK 결과에서 같은 K라도 인접 구조는 쉽고 무작위 구조는 어렵습니다. Guestrin 등에서도 비용을 정하는 것은 유도 폭입니다. 따라서 K_i의 분포(평균, 최대)와 함께 **의존 그래프의 유도 폭(또는 트리 폭의 상한)** 과 PC를 같이 적는 것이 "K가 다른 두 측정을 설명하는가"라는 가설을 공정하게 시험하는 길입니다 (두 문헌을 이은 제 해석).
6. Simon의 두 명제는 구조 측정의 타당성 검사로 쓸 수 있습니다: 블록 안의 반응은 블록 밖과 단기에 독립인가, 블록 밖의 영향은 집계량을 통해서만 들어오는가.

**값 (하나를 바꾸거나 다시 맞추면 다른 부품의 자기 지표가 얼마나 움직이는가)**

m_i = 부품 i의 자기 지표, θ_j = 부품 j의 매개변수 묶음.

1. 국소 교차 민감도: J_ij = ∂m_i/∂θ_j. Morris의 기본 효과로 근사하면 EE_{i←j} = [m_i(θ + Δe_j) − m_i(θ)]/Δ, μ*_{i←j} = 평균 |EE|, σ_{i←j} = 표준편차. i ≠ j인 μ*가 값의 얽힘이고, **σ가 큰 칸은 제3의 부품 상태에 따라 효과가 달라지는(고차 얽힘) 칸**입니다. 비용 r(k+1)회.
2. 전역 교차 민감도 (Sobol 지수를 부품 단위로 옮긴 것, 제 제안): 출력 Y를 m_i로, 입력 묶음을 θ_j로 두고 S_{i←j} = Var_{θ_j}(E[m_i | θ_j]) / Var(m_i), ST_{i←j} = 1 − Var(E[m_i | θ_~j]) / Var(m_i). 부품 j의 값 얽힘 = Σ_{i≠j} ST_{i←j}, 또는 ST_{i←j}가 문턱을 넘는 i의 수(구조의 K_i와 같은 단위가 되어 직접 비교할 수 있습니다). ST − S 는 상호작용 몫. 주의: 표준 Sobol 분해는 입력 독립을 가정하므로, 함께 맞춘 매개변수(서로 상관됨)에는 사전 범위에서의 독립 표집으로 계산해야 합니다. 묶음 지수의 식은 이번에 읽은 개관에 없었으니 채택 전에 Saltelli 등의 교재에서 확인이 필요합니다.
3. 다시 맞춤에 대한 이동 (BWT를 옮긴 것): 쌓는 순서 1..T에 대해 R_{t,i} = t번째 부품까지 넣고 맞춘 뒤 부품 i의 자기 지표. **BWT = (1/(T−1)) Σ_{i<T} (R_{T,i} − R_{i,i})**. 부품 하나를 넣을 때의 값 얽힘은 Δ_i(t) = R_{t,i} − R_{t−1,i} (i < t)의 크기와 0이 아닌 i의 수. MacAlpine & Stone의 "이음매만 다시 배운다"는 절차와 같은 행렬 위에서 비교할 수 있습니다.
4. 매개변수 공간의 얽힘 (Gutenkunst 등의 헤시안을 옮긴 것): H = ∂²χ²/∂log θ ∂log θ 를 부품별 블록으로 나눠, 블록 밖 질량의 비 Σ_{a≠b} ‖H_ab‖² / ‖H‖², 그리고 뻣뻣한 고유벡터가 몇 개 부품에 걸치는지. 자기 관측량에만 맞추면 χ²가 부품별 합이라 H가 블록 대각이 되고, 최종 결과에 함께 맞추면 블록 밖이 채워집니다. **두 보정 방식의 차이를 실험 전에 수식으로 예측하게 해 주는 지표**입니다 (제 제안).
5. 되먹임의 크기 (Liu 등; Jacob 등의 절단 분포를 옮긴 것): 부품 j를 자기 관측량에만 맞춘 값 θ_j^own 과 함께 맞춘 값 θ_j^joint 의 차 ‖θ_j^joint − θ_j^own‖ / s_j (s_j는 자기 관측량만으로의 추정 불확실성). 이것이 "다른 부품의 오차를 메우느라 끌려간 정도"입니다.

**결과 (통과/실패가 바뀐 시험의 수와, 그중 명세가 바뀌라고 하지 않은 것의 수)**

시험 집합 T, 변경 c 전후의 통과 여부 p_before(t), p_after(t), 명세가 바뀌라고 한 시험의 집합 S(c).

1. 바뀐 시험 F(c) = {t : p_before(t) ≠ p_after(t)}, **churn = |F|/|T|** (Cormier 등의 정의를 시험 집합에 옮긴 것).
2. 의도하지 않은 변화 U(c) = F(c) \ S(c). 보고: |F|, |U|, |U|/|F|. Cormier 등의 "불필요한 churn"에 해당합니다.
3. 방향: 음의 뒤집힘 NF(c) = {t : 통과 → 실패}, **NFR = |NF|/|T|** (Yan 등). 의도하지 않은 음의 뒤집힘 |NF \ S| 가 "무너짐"의 가장 좁은 정의입니다. 평균 통과율이 올라도 NFR은 0이 아닐 수 있다는 것이 이 문헌의 요점입니다.
4. 경험적 의존 행렬 (Zimmermann 등의 지지도와 신뢰도를 옮긴 것): 변경 이력에서 supp(a ⇒ b) = a를 건드린 변경 중 b의 시험이 뒤집힌 횟수, conf(a ⇒ b) = supp / (a를 건드린 변경 수). 이 행렬을 구조의 V와 견주면 **"표가 예측한 얽힘 대 실제로 관찰된 얽힘"** 의 정밀도와 재현율이 나옵니다. Clarkson 등의 가능성(l) × 영향(i)도 같은 자료에서 l_ba = conf(a ⇒ b), i_ba = 뒤집힌 시험의 비율이나 지표 변화량으로 채울 수 있습니다 (결합 수식은 원문 확인 뒤 채택).
5. 의도하지 않은 뒤집힘마다 **그것을 일으키는 어휘 값 조합의 최소 크기 t** 를 기록하면(Kuhn 등의 결함 상호작용 수), 우리 엔진에서 t의 분포가 얼마에서 끊기는지가 (다)의 시험 수 계산에 바로 들어갑니다.
6. Giffin 등의 증폭자/흡수자 구분: 부품별로 (자기가 일으킨 의도 밖 변화 − 자기가 받은 의도 밖 변화)/(둘의 합). 수식은 원문 확인이 필요합니다.

요청하신 질문 "Sobol 지수 등이 값의 얽힘을 재는 데 쓰일 수 있는가"에 대한 답: 쓸 수 있습니다. 다만 선행 연구가 "부품 사이의 얽힘"을 Sobol 지수로 잰 사례를 이번에 찾은 것은 아니고, 출력을 부품의 자기 지표로, 입력을 다른 부품의 매개변수 묶음으로 두는 것은 표준 정의의 적용입니다. 값싼 선별에는 Morris, 최종 보고에는 총효과 지수가 맞습니다.

### (나) 핵심 실험에 대한 선행 결과와 예측

**직접적인 선행 실험이 있는가.** "부품별 보정 대 통합 보정을 견주고, 그 뒤 새 부품을 넣었을 때의 견고함을 잰" 실험은 **찾지 못했습니다.** 가장 가까운 것들과 각각 빠진 부분:

| 가까운 선행 | 한 것 | 우리 실험과의 차이 |
|---|---|---|
| Dommenget & Rezny (2018) | 참값을 아는 단순 기후 모형에서 조율과 플럭스 보정을 섭동 물리 앙상블로 비교. 조율은 적합은 높이나 참 물리에 가까워지지 않고 부분 모형 사이에 상쇄 오차를 만듦 | 부품별 보정이 아니라 플럭스 보정이 대조군. 새 부품 추가가 아니라 강제력 변화에 대한 반응. 초록만 확인 |
| Hrachowitz 등 (2014) | 11개 모형에서 유량만의 보정 대 과정 지식 제약을 견줌. 보정 적합은 같고 검증과 내부 서명은 제약 쪽이 나음 | 제약은 "자기 관측량에 맞춤"이 아니라 사전 지식. 확장은 다른 기간에 대한 검증 |
| Hourdin 등 (2021) II | 과정 수준에서 매개변수 공간을 먼저 줄이고 그 안에서 전구 지표로 조율 | 전구 지표만으로 조율한 것과의 대조가 (읽은 범위에) 없음 |
| Santanello 등 (2013) | 부품(지면)을 따로 맞춘 뒤 결합 성능을 봄 | 통합 보정 대조군 없음 |
| Golaz 등 (2013) | 표적에 똑같이 맞는 세 구성이 표적 밖에서 크게 갈림 | 통합 보정만 다룸 |
| Yosinski 등 (2014) | 함께 훈련된 층을 가르면 성능이 떨어짐(공적응) | 신경망 층, 보정 방식의 비교는 아님 |

**선행 결과가 주는 예측** (근거와 함께, 강한 순서로)

1. **통합 보정은 부품의 값을 하나로 정하지 못한다.** 근거: Beven(등결과성), Mauritsen 등(그럴듯한 조율본 셋), Gutenkunst 등(집합 적합에서 매개변수 구간이 50배 넘게 넓음). 예측: 야드 분포에 함께 맞추면 씨앗(seed)이나 초기값에 따라 부품 매개변수가 크게 갈리고, 야드 분포 적합은 거의 같다. 측정: 반복 보정 사이의 매개변수 분산, 헤시안의 블록 밖 질량.
2. **통합 보정에서는 부품 하나를 고치거나 넣으면 전체가 나빠지는 일이 생긴다.** 근거: Hourdin 등 2017의 문장("Improving one part of the model may then make the skill … worse"), Schmidt 등의 사례(CAM6의 새 대류 방식이 ENSO를 악화시켰다가 재조율로 회복; NCEP의 경계층 변경을 되돌림), Sculley 등의 개선 교착, Dommenget & Rezny의 "상쇄 오차가 이후 개발을 방해". 예측: 새 부품을 넣고 다시 맞추지 않으면 통합 보정 쪽의 의도 밖 뒤집힘(|U|, NFR)과 야드 분포 악화가 더 크다. 다시 맞추면 야드 분포는 회복되지만 **기존 부품의 값이 더 많이 움직인다** (BWT, 되먹임 크기).
3. **표적에 똑같이 맞아도 표적 밖에서는 갈린다.** 근거: Golaz 등(현재 기후는 같고 20세기 온난화는 0.22, 0.57, 약 0°C), Kirchner, 인과 위계 정리(유비). 예측: 야드 분포 적합이 같은 통합 보정본들이 개입 시험(임무를 바꾸거나 부품을 넣음)에서 서로 다른 답을 낸다. 이 분산 자체를 보고할 가치가 있습니다.
4. **부품별 보정만으로는 전체 결과가 맞는다는 보장이 없다.** 근거: Schmidt 등(성분 조율은 결합하면 유지되지 않을 수 있어 결합 상태에서 다시 조율), Balakrishna 등(집계 보정이 부품 사이 상호작용을 잡는 단계로 따로 있음), Santanello 등(따로 맞춘 것이 건조 사례에서만 이전됨), Hourdin 등 2021(결합 실행은 손 조정이 필요), Gutenkunst 등(개별 측정으로 예측을 좁히려면 모든 매개변수를 정밀하게 재야 함), Ethiraj & Levinthal(실제 얽힘을 무시하고 잘게 쪼개면 더 나쁨). 예측: 부품별 보정은 야드 분포의 기준 적합이 더 나쁘다. **핵심 실험의 실제 질문은 "어느 쪽이 덜 무너지는가"와 함께 "그 대가로 기준 적합을 얼마나 잃는가"** 입니다. 두 축을 같이 보고하지 않으면 부품별 보정이 무조건 유리하게 보입니다.
5. **부품별 보정은 구조 오차를 드러내고, 통합 보정은 가린다.** 근거: Hourdin 등 2021(거친 격자에서 양립 영역이 비어 구조 한계가 드러남), Brynjarsdóttir & O'Hagan(불일치를 무시하면 편향되고 과신), Liu 등(의심스러운 모듈이 좋은 모듈을 오염). 예측: 부품의 모형 꼴이 틀렸을 때 부품별 보정은 자기 지표에서 맞지 않는 것으로 나타나고, 통합 보정은 다른 부품의 값을 틀어서 메운다. 일부러 한 부품의 꼴을 틀리게 한 조건을 넣으면 이 차이를 직접 볼 수 있습니다.
6. **가운데 방식이 가장 나을 가능성.** 근거: Hourdin 등 2021(과정 수준으로 먼저 좁히고 그 안에서 전구 조율), Balakrishna 등(따로 추정한 값에서 벗어나는 것을 벌점으로), Hrachowitz 등(제약을 건 보정), Jacob 등(예측 성능으로 모듈식과 완전 방식 중에 고름). 실험에 세 번째 팔(부품별로 먼저 맞추고, 그 값 근처로 묶은 채 야드 분포에 맞춤)을 넣는 것을 권합니다.

**반대쪽 증거와 주의**

- Mauritsen 등: 조율 선택이 기후 민감도에 준 영향은 예상보다 작았습니다. 상쇄가 있어도 표적 밖 성질이 항상 크게 갈리는 것은 아닙니다.
- Gutenkunst 등: 모형의 꼴이 고정되어 있고 옳다면, 집합 적합이 개별 측정보다 예측을 더 잘 좁힙니다. 통합 보정의 약점은 **모형이 바뀔 때(확장)** 와 **꼴이 틀렸을 때** 나타나는 것이지 일반적인 열등함이 아닙니다.
- Jacob 등: 모든 모듈이 옳게 명세되었으면 완전(통합) 방식이 최적입니다.
- Liu 등: 모듈화는 분산을 과소 추정할 수 있습니다.
- 기후와 수문의 사례는 대부분 관찰과 사례 보고이고 대조 실험이 아닙니다. 위 예측 2, 3의 근거는 강한 편이지만 "얼마나"에 대한 숫자는 우리 영역으로 옮겨지지 않습니다.

**실험 설계에 대한 시사** (제 제안)

- 참값을 아는 쌍둥이 실험(Dommenget & Rezny, Gutenkunst 등의 방식): 알려진 매개변수로 자료를 만들고 두 보정 방식의 **매개변수 복원**을 먼저 봅니다. 실제 자료에서는 참값이 없으므로 이것이 유일하게 "옳은 이유로 맞았는가"를 직접 재는 조건입니다.
- 보정마다 여러 번 반복해 등결과성의 폭을 잽니다.
- 결과는 최소 세 가지를 같이 냅니다: 기준 야드 분포 적합, 새 부품 삽입 직후(다시 맞추기 전)의 변화, 다시 맞춘 뒤의 변화(다른 부품의 값 이동 포함).

### (다) 시험 수의 증가

- 확인된 결과: 변수 n개가 각각 v개 값을 가질 때 t-방향 조합을 모두 덮는 시험 수는 **고정된 t, v에 대해 Θ(log n)** 이고(Sarkar & Colbourn 서론), NIST의 실무 근사는 **v^t · log n 에 비례**입니다(SP 800-142, 2.1.2절). 전수 시험 v^n 과 대비됩니다.
- 상한의 구체적 꼴 (자연 로그): N ≤ (ln C(n,t) + t ln v) / ln(v^t/(v^t−1)). ln(x/(x−1)) ≈ 1/x 이므로 대략 **N ≲ v^t · t · (ln n + ln v)** 입니다 (근사는 제 계산). 점근 계수는 (t−1)·v^t·ln n 수준까지 내려갑니다(Godbole–Skipper–Sunley).
- 하한: 어느 t개 열에서도 v^t개 조합이 나와야 하므로 N ≥ v^t. 그리고 열이 모두 달라야 하므로 n에 대해 로그 증가는 피할 수 없습니다.
- 값의 수가 변수마다 다르면 가장 큰 t개의 값 수의 곱이 지배합니다 ([기억], 이번에 확인하지 않음).
- 상한 공식에 넣어 본 숫자 (제 계산, 존재 상한이지 실제 도구가 내는 수가 아님; 도구는 보통 더 적게 냅니다):

| t | v | n | 하한 v^t | SLJ 상한 | Sarkar–Colbourn 상한 | 전수 v^n |
|---|---|---|---|---|---|---|
| 2 | 5 | 11 | 25 | 178 | 124 | 4.9×10^7 |
| 2 | 5 | 22 | 25 | 213 | 159 | 2.4×10^15 |
| 2 | 10 | 22 | 100 | 1,000 | 642 | 10^22 |
| 3 | 5 | 22 | 125 | 1,515 | 1,039 | 2.4×10^15 |
| 3 | 10 | 22 | 1,000 | 14,241 | 8,336 | 10^22 |
| 4 | 5 | 22 | 625 | 9,577 | 6,182 | 2.4×10^15 |
| 4 | 10 | 22 | 10,000 | 181,072 | 98,973 | 10^22 |

- 읽는 법: **어휘의 "변수 수"(행위자 수, 임무 칸 수)가 늘어나는 것은 싸고(로그), "한 칸의 값 수"와 "덮어야 하는 조합의 크기 t"가 늘어나는 것은 비쌉니다(v^t).** 따라서 필요한 시험 수를 정하는 것은 우리 엔진에서 의도 밖 뒤집힘을 일으키는 조합의 크기가 어디서 끊기느냐입니다. Kuhn 등의 소프트웨어 자료에서는 4–6이었지만 시스템마다 2개 이하의 비율이 53–97%로 달랐으므로, (가)-결과-5의 t 분포를 직접 재야 합니다. 얽힘을 낮게 가둔 설계라면 t가 작게 끊길 것이라는 것이 시험 가능한 가설이 됩니다 (제 해석).
- 주의: 덮개 배열은 **각 조합이 한 번은 나온다**는 것만 보장합니다. 확률적 시뮬레이터에서는 조합마다 반복이 필요하므로 실제 실행 수는 여기에 반복 수가 곱해집니다.

---

## 4. 확인하지 못한 것, 접근이 막힌 것

**원문을 열지 못한 것**

- Kuhn, Wallace, Gallo (2004) 원문 PDF (보관본이 빈 페이지로 돌아옴). 누적 비율 표는 NIST 옛 페이지의 비공식 거울본(csrc.nist.rip)과 SP 800-142에 의존.
- Clarkson, Simons, Eckert (2004) 원문 (유료). 결합 가능성과 결합 위험의 수식은 [기억]일 뿐입니다. 2차 출처 여섯 곳을 봤지만 식을 옮겨 적은 곳이 없었습니다.
- Bhostgusters 원문 PDF. 평가 방법, "스타일러스", 실시간 성능 미확인.
- Data-Driven Ghosting 본문 (초록만). 평가 지표 미확인.
- Baldwin & Clark (2000) 책 본문.
- Weinberger (1991), Weinberger (1996) 본문. 1996의 "K≥3, 무작위 이웃"은 2차 출처 둘이 일치하게 전하는 내용.
- Couvreux 등 (2021) 본문 (HAL이 접근 거부), Hrachowitz 등 (2014) 본문, Dommenget & Rezny (2018) 본문, Mauritsen 등 (2012) 본문, Golaz 등 (2013) 원문 (GFDL 요약만), Giffin 등 (2009) 본문, Brynjarsdóttir & O'Hagan (2014) 본문, DeCarlo, Mahadevan, Smarslok의 "Segmented Bayesian Calibration of Multidisciplinary Models" (AIAA Journal; 존재만 확인, 초록 페이지가 막힘. 구획별 보정과 동시 보정을 다루는 것으로 보여 **핵심 실험과 가까울 수 있으니 직접 확인할 가치가 있습니다**).

**일부만 읽은 것** (도구가 앞 10만 자까지만 처리)

- Bareinboim 등 27장 (뒤 2만 자 미독), Hourdin 등 (2021) II (6.3절 뒤 미독), Jacob 등 (2017) (뒤 2만 자 미독), SP 800-142 (뒤 2만 자 미독).

**확인하지 못한 사실**

- CTG의 게재처(ICRA 2023), Sarkar & Colbourn의 학술지 게재 정보, Beven (2006)의 권호와 쪽, Mauritsen 등의 저자 전체와 논문 번호, Santanello 등의 게재 연도(2013)와 권호: 모두 [기억].
- Dommenget & Rezny (2018)의 둘째 저자 이름은 읽은 서지 페이지들에 저자란이 없어 검색 결과의 표기에 의존했습니다 (EGU 2016 초록은 Dommenget 단독).
- Liu, Bayarri, Berger의 저자 순서: 원고판은 "Liu, Bayarri, Berger", DOI 안내 페이지는 "Bayarri, Berger, Liu"로 보였습니다. 인용 전에 확인이 필요합니다.
- Sobol 지수의 입력 묶음 판과 총효과 지수의 닫힌 꼴은 읽은 출처에서 식이 깨져 있어 표준 꼴을 적었습니다.
- Kauffman의 원 논문들(Kauffman & Levin 1987; Kauffman & Weinberger 1989; Kauffman 1993)은 이번에 보지 않았습니다.
- WOSAC의 2024년 이후 지표 변경 여부.
- Gargano–Körner–Vaccaro 결과의 로그 밑.

**찾아보지 못했지만 관련이 있을 수 있는 방향** ([기억]에 의한 단서, 미확인)

- 원자력 열수력 계통 코드 검증에서 "상쇄 오차(compensating errors)"와 개별 효과 시험 대 종합 효과 시험의 구분. OECD/NEA CSNI의 척도 보고서를 열어 봤지만 읽은 범위에서는 그 문구를 찾지 못했습니다.
- 거시경제학의 Lucas 비판 (집계 자료에 맞춘 매개변수는 정책이 바뀌면 불변이 아님). 검색 결과에 존재만 확인.
- 분자 동역학 역장에서 특정 물 모형과 함께 맞춘 매개변수의 이전 불가능성 (오차 상쇄).
- Plummer (2015), "Cuts in Bayesian graphical models", Kennedy & O'Hagan (2001): 검색 목록에서 존재만 확인.
