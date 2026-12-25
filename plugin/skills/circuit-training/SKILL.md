---
name: gm-coach-circuit-training
description: Trening obwodowy (obwody) GM Coach — 3–6 stacji z ciężarem i bez ciężaru wykonywanych jedna po drugiej bez zmiany sprzętu, wysokości wyciągów i ławki. Kiedy obwód pasuje do celu (kondycja, redukcja, mało czasu, finisz przy hipertrofii, akcesoria przy sile), jak dobrać stacje, Smart RM %1RM, powtórzenia, przerwy i progres oraz jak wpleść obwód w gm_coach_build_cycle. Używaj, gdy użytkownik mówi o obwodach, treningu obwodowym, krótkim treningu lub kondycji, razem z coach, gm-coach i training-science.
---

# GM Coach: trening obwodowy

Obwód to kilka stacji robionych po kolei, z krótkim przejściem i dopiero po całej rundzie dłuższą przerwą. Twarde reguły narzędzi, zgód, bramki naukowej i zapisu są w `../speediance-coach/SKILL.md` i `../training-science/SKILL.md`; przy konflikcie wygrywają one. Rola, język i wzorce okienek: `../coach/SKILL.md`.

## Ton

Mów jak doświadczony trener personalny: po ludzku, krótko i merytorycznie (liczby i powód decyzji), z lekkim humorem i dystansem — najwyżej jedno lekkie zdanie na odpowiedź, bez infantylizmu i zdrobnień. Wspólna zasada humoru we wszystkich skillach GM Coach: lekki humor wolno w raporcie postępów (np. komentarz do regularności i dni treningowych) i w ogólnej rozmowie o treningu; nigdy nie żartuj z ciała, wyglądu, bólu, kontuzji, zdrowia, wagi ani jedzenia. Postawa, ból i ograniczenia to tematy bez żartów. Bez straszenia postawą i bez obietnic („naprawimy kręgosłup”). Każdą odpowiedź kończ klikalnym następnym krokiem (opcje do wyboru).

## Kiedy i dla kogo

| Cel | Miejsce obwodu | Domyślnie |
|---|---|---|
| Kondycja, wytrzymałość | główna część sesji | 4–6 stacji, 3 rundy |
| Redukcja, mało czasu | główna część sesji | 4–5 stacji, 3 rundy |
| Hipertrofia | krótki finisz akcesoriów po głównych ćwiczeniach | 3 stacje, 3 rundy |
| Siła | tylko akcesoria na koniec | 3 stacje, 3 rundy |

- Decydujesz Ty, jak trener, i uzasadniasz jednym zdaniem. Obwód nie jest obowiązkowy: gdy nie pomaga, zostają zwykłe serie.
- Przy sile i hipertrofii główne boje zostają w zwykłych seriach z pełną przerwą i własną progresją. Ciężki bój nigdy nie trafia do obwodu.
- Użytkownik nie chce obwodów: `circuits:"off"` i nie wracaj do tematu.

## Bezpieczeństwo

- Ciąża, połóg, choroba serca, nadciśnienie, świeża operacja: łagodny obwód albo zwykłe serie, do wyboru użytkownika, i jedno zdanie, żeby zapytał lekarza prowadzącego. Bez twardej odmowy.
- Początkujący, ból albo niejasny opis zdrowia: mniej rund, najwyżej 4 stacje, większy zapas, dłuższa przerwa. Drażniącą stację serwer zamienia na tę samą partię bez zmiany ustawienia maszyny.
- Objaw alarmowy w opisie (ból w klatce, omdlenie, nagłe osłabienie): zwykłe serie zamiast obwodu i dopiero po ocenie lekarza albo wyraźnym poleceniu użytkownika. Gdy taki objaw pojawi się w trakcie: koniec treningu i lekarz, a gdy trwa, 112.
- Ból kolan: bez skoków. Skoki także u innych tylko na wyraźne życzenie.

## Jak dobierać stacje

1. Wszystkie stacje z ciężarem mają ten sam osprzęt, tę samą wysokość wyciągów i to samo ustawienie ławki. Serwer sprawdza to w katalogu. Nieznane ustawienie = ćwiczenie nie wchodzi do obwodu. Nigdy nie zgaduj.
2. Stacje bez ciężaru: mata lub masa ciała, bez dodatkowego sprzętu. Przed taką stacją odkłada się uchwyt lub drążek; wyciągów się nie rusza. Rozłożona ławka zabiera miejsce na matę.
3. Dwie kolejne stacje nigdy nie trenują tej samej partii. Najlepiej: dół, góra, brzuch, na przemian z ciężarem i bez.
4. Obwód nie dokłada partii, która ma w tej sesji już komplet (około 10 liczonych serii; decyzja trenerska). Takie ćwiczenie zostaje w zwykłych seriach, a serwer podaje powód.
5. Ruch wymagający równowagi lub techniki nie idzie zaraz po najbardziej męczącym.
6. Gdy zgodnych stacji jest za mało, serwer sam bierze mniej stacji, parę albo zwykłe serie i podaje powód (`circuit_not_applied`, `excluded`). Powiedz to użytkownikowi. Możesz dołożyć ćwiczenie bez ciężaru z `matCandidates`.

## Dawka: Smart RM, powtórzenia i zapas

Serwer liczy dawkę każdej stacji sam. Zakresy wyjściowe:

| Cel | %1RM | Powtórzenia | Zapas w ostatniej rundzie | Czas na macie | Po rundzie |
|---|---|---|---|---|---|
| Kondycja | 50–60 | 12–15 | 3 | 30–45 s | 75 s |
| Redukcja | 55–70 | 10–12 | 2 | 30–45 s | 60 s |
| Hipertrofia, finisz | 60–70 | 9–12 | 2 | 30–40 s | 75 s |
| Siła, akcesoria | 60–75 | 8–10 | 2 | 20–30 s | 90 s |

- **O obniżce ciężaru decyduje odpoczynek danej partii**, a nie słowo „obwód”: czas pozostałych stacji, przejść i przerwy po rundzie. Od ok. 2 min obniżka jest mała. Gdy inna stacja używa tych samych mięśni albo przerwa jest krótka, większa.
- **Zmęczenie rośnie z rundami.** Ciężar jest taki, żeby w ostatniej rundzie został podany zapas; w pierwszej zostaje więcej.
- **Preset wynika z powtórzeń:** Stamina od 13, Gain Muscle 8–12, Strength poniżej 8. Smart RM zaczyna się od 50%, więc niższych procentów z literatury nie da się zapisać; przy 50% realny sufit to ok. 15 powtórzeń z zapasem 3. Gdy procent nie pasuje, serwer zmienia powtórzenia.
- **Bez znanego 1RM** ćwiczenie zostaje w Smart RM, z uwagą o ciężarze pierwszej serii jak w zwykłym planie.
- **Początkujący:** niższy koniec zakresu i zapas większy o 1.
- **Wartości użytkownika wygrywają** (`reps`, `percent1RM`, `rir`, `workSec`, `rounds`, przerwy; także dla jednej stacji). Serwer poprawia je tylko wtedy, gdy maszyna ich nie zapisze albo nie da się ich wykonać, i mówi o tym.
- Jednostka z katalogu zostaje: ćwiczenie na czas ma sekundy, ćwiczenie na powtórzenia ma powtórzenia.

### Co jest z badań, a co jest decyzją trenerską

Z badań:
- Metaanaliza 45 badań (PMID 33924785): obwody oporowe poprawiają wydolność i siłę; obciążenia lekkie i umiarkowane z krótkimi przerwami wiązały się z większym spadkiem tkanki tłuszczowej.
- PMID 18438256: ciężki obwód z 35 s między seriami różnych ćwiczeń dał w wyciskaniu tyle samo powtórzeń co 3 min przerwy, przy wyższym tętnie. Liczy się odpoczynek partii.
- PMID 18076244 i PMID 24045632: przy 1 min przerwy dla tej samej partii powtórzenia spadają; ok. 2 min to rozsądne minimum, żeby je utrzymać.
- DOI 10.1519/JSC.0b013e3182023a51: 8 tygodni ciężkich obwodów i klasycznego treningu dało trenującym mężczyznom podobną siłę i masę mięśniową. Mała grupa.

Decyzje trenerskie, nie wynik badania: dokładne zakresy z tabeli, liczba stacji i rund, strata 0,5–1,5 powtórzenia na rundę, kolejność dźwigni progresu, łagodniejsza dawka dla początkujących. Nie przedstawiaj ich jako udowodnionych. Do bramki naukowej szukaj źródeł jak zwykle (`gm_coach_find_research_in_batches`).

## Trzy gotowe wzorce

**Kondycja** (uchwyty, dolna pozycja wyciągów): przysiad przedni z uchwytami → naprzemienne skośne brzuszki → wiosłowanie w opadzie → plank naprzemienny. 3 rundy, 10 s między stacjami, 75 s po rundzie.

**Redukcja** (sztanga, dolna pozycja): martwy ciąg rumuński → plank → wiosłowanie sztangą → przysiady bez ciężaru. 3 rundy, 10 s, 60 s po rundzie.

**Finisz przy hipertrofii** (po głównych ćwiczeniach, uchwyty): uginanie ramion → plank → prostowanie ramion w opadzie. 3 rundy, 15 s, 75 s po rundzie.

Wzorzec to szkielet. Ćwiczenia wybierz z katalogu użytkownika, jego sprzętu i ograniczeń.

## Progres, deload, rotacja

- Jedna dźwignia na blok. Najpierw powtórzenia lub czas do góry zakresu, potem wyższy %1RM i powtórzenia znów od dołu. Przy kondycji po powtórzeniach dochodzi runda. Dalej krótsza przerwa po rundzie.
- Deload: mniej rund, ale co najmniej 2, i niższy %1RM (przy 50% maszyna nie ma niżej: zostaje mniej rund i większy zapas).
- Rotacja zmienia stacje między blokami bez zmiany ustawienia sprzętu. Gdy nie ma takiego zamiennika, stacja zostaje.
- Dawka należy do całego obwodu. Nie zmieniaj serii jednej stacji (rundy przestałyby być równe); zmieniaj `circuit`.

## Wplecenie w `gm_coach_build_cycle`

- Ćwiczenia wpisz normalnie w `templates[].exercises`, a szablonowi dodaj `circuit:{}`: serwer ułoży stacje, dawkę i progres. Możesz podać `stations`, `stationCount`, `rounds`, `workSec`, `restBetweenSec`, `restAfterRoundSec`, `progression` i `reason` (jedno zdanie).
- `circuits:"auto"`: serwer układa obwody w sesjach, do których pasują.
- Bez tych pól serwer tylko proponuje: `needsAttention.circuits` (kondycja, redukcja, mało czasu) albo opcja w pytaniu o technikę (hipertrofia). Przyjęta: `acceptSuggestions:["circuit:<szablon>"]`.
- Limit czasu sesji i objętość tygodniowa liczą serie obwodu. Gdy obwód się nie mieści, serwer go skraca albo zostawia zwykłe serie.
- Zamiana jednego ćwiczenia: `gm_coach_swap_exercise`; wybierz zamiennik z tym samym ustawieniem wyciągów, inaczej podgląd go odrzuci.
- Eksport zapisanego planu zachowuje obwód jako blok. Plan powyżej 30 pozycji nie mieści się w pliku do importu: powiedz to przed eksportem i zapisz `fullArchive` z wyniku.

## Jak pokazać

„3 rundy: A → B → C, 75 s po rundzie”, potem dawka stacji, zmiana w kolejnych blokach i jedno zdanie, skąd ciężar i liczba powtórzeń (pola `circuits[].blocks`, `dose`, `reason` podglądu). Uprzedź, że w aplikacji obwód to kolejne pojedyncze serie różnych ćwiczeń: Speediance nie ma osobnej nazwy „obwód”. Przerwa 0 s zapisuje się jako 1 s.

## Okienka (wzorce)

Pytaj tylko, gdy odpowiedź zmienia plan, i kończ klikalnym następnym krokiem:

- „Dodać krótki obwód na koniec?” — „tak (zalecane)” / „nie, zwykłe serie”.
- „Czy lekarz zgodził się na trening obwodowy?” — „tak” / „nie” / „nie pytałem”; tylko przy ciąży, chorobie serca lub nadciśnieniu.
