<p align="center">
  <img src="docs/logo.png" alt="Logo GM Coach" width="160">
</p>

<h1 align="center">GM Coach</h1>

<p align="center">
  Plugin trenera AI dla Speediance Gym Monster. Planuje trening siłowy w Codex, ChatGPT i Claude na podstawie historii Twoich treningów i aktualnych badań.
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Polski</b>
</p>

<p align="center">
  <a href="#instalacja-jednym-poleceniem"><b>Instalacja jednym poleceniem (Codex / Claude)</b></a>
</p>

<p align="center">
  <a href="https://github.com/gmcoach-plugin/gmcoach/releases/latest"><img src="https://img.shields.io/github/v/release/gmcoach-plugin/gmcoach?label=wydanie" alt="Najnowsze wydanie"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencja-PolyForm%20Noncommercial-blue" alt="Licencja PolyForm Noncommercial"></a>
  <a href="https://ko-fi.com/gmcoach"><img src="https://img.shields.io/badge/Ko--fi-wesprzyj-FF5E5B?logo=kofi&logoColor=white" alt="Wesprzyj na Ko-fi"></a>
</p>

<p align="center">
  <img src="docs/gm-coach-claude-workout.png" alt="GM Coach w Claude pokazuje jutrzejszy trening na Gym Monster" width="640">
</p>

## Funkcje

### Planowanie

- **Plany treningowe:** tworzy programy Gym Monster: siłowe, czasowe i cardio, wyłącznie z ćwiczeń i akcesoriów, które potwierdzisz, razem z dopasowaną rozgrzewką i rozciąganiem.
- **Cykle wielotygodniowe:** planuje progresję i deload tydzień po tygodniu, z datami, i zapisuje cały cykl po jednym zatwierdzeniu.
- **Smart RM i tryby oporu:** korzysta z presetów Gain Muscle, Stamina i Strength oraz trybów Standard, Chain i Eccentric albo ze stałego ciężaru dobranego na podstawie Twojego 1RM.
- **Edycja zapisanych treningów:** zmienia przerwy, tryb oporu, ciężar lub kolejność ćwiczeń i przed zapisem pokazuje różnice.
- **Kalendarz:** odczytuje kalendarz Speediance i dodaje zapisane treningi do wybranych dni.
- **Czas sesji:** szacuje długość treningu i dopasowuje plan do czasu, którym dysponujesz.

### Analiza i regeneracja

- **Historia treningów:** odczytuje ukończone sesje z seriami, obciążeniami, tętnem, danymi z wioślarza i statystykami okresu.
- **Porównanie sesji:** porównuje dwie ukończone sesje seria po serii.
- **Dane o regeneracji:** odczytuje raporty zdrowotne Speediance, takie jak sen, HRV, zmęczenie i obciążenie mięśni, za Twoją zgodą.

### Indywidualne prowadzenie

- **Profil treningowy:** krótki wywiad zapisuje lokalnie Twoje cele, preferencje i ograniczenia.
- **Plany z uwzględnieniem kontuzji:** bierze pod uwagę zgłoszone ograniczenia ruchowe.
- **Sprzęt:** sprawdza Twoje akcesoria i wymagania każdego ćwiczenia oraz przeszukuje katalog ćwiczeń Gym Monster.
- **Decyzje oparte na badaniach:** przeszukuje PubMed i łączy decyzje w planie z prawdziwymi źródłami.

### Więcej

- **Oficjalne treści:** przegląda oficjalne treningi i programy Speediance.
- **Udostępnianie i import planów:** eksportuje plan lub zapisany trening do pliku oraz importuje udostępnione plany i treningi z plików JSON. Przed zapisem sprawdza każde ćwiczenie i dawkę.
- **Szybki trening testowy:** tworzy jednorazową sesję testową, żeby wypróbować ćwiczenie lub ustawienie.
- **Kilka kont:** obsługuje kilka profili Speediance na jednym komputerze.
- **Limit szablonów:** wykrywa pełną listę szablonów i proponuje usunięcie nieużywanych, wyłącznie za Twoją zgodą.
- **Diagnostyka:** sprawdza wersję pluginu i połączenie z kontem Speediance.

### Bezpieczeństwo i prywatność

- **Bezpieczny zapis:** pokazuje pełny podgląd planu i zapisuje go na koncie dopiero po Twoim wyraźnym potwierdzeniu.
- **Przerwany zapis:** jeśli zapis zostanie przerwany, GM Coach przed ponowną próbą sprawdza konto, co chroni przed zdublowaniem treningu. Cykl wielotygodniowy jest kontynuowany od miejsca przerwania.
- **Pamięć lokalna:** zapamiętuje informacje, o które poprosisz, na przykład sprzęt albo preferencje, i usuwa je na Twoje życzenie.
- **Lokalnie i prywatnie:** działa na Twoim komputerze, a hasło Speediance zostaje w systemowym magazynie haseł.

## Jak to działa

GM Coach przechodzi przez kolejne kroki i pokazuje postęp podczas przygotowywania planu:

<p align="center">
  <img src="docs/gm-coach-plan-steps.png" alt="Kroki przygotowania planu w GM Coach: profil i audyt wywiadu, historia i kalendarz, ćwiczenia i dawki, ocena naukowa i podgląd, plan do akceptacji" width="330">
</p>

Gdy plan jest gotowy, GM Coach pokazuje cały trening, wyjaśnia swoje wybory i przed zapisem czeka na Twoją zgodę:

<p align="center">
  <img src="docs/gm-coach-plan-approval.png" alt="GM Coach pokazuje kompletny sobotni trening z trybem Eccentric, gotowy do zatwierdzenia" width="640">
</p>

## Nowości w 1.0.745

### Naprawione
- **Narty i wiosła** zapisują się w całości. Speediance oddawał serie na czas pod kodem, którego GM Coach nie znał, i cały zapis stawał.
- **Limity maszyny:** żaden ciężar w planie nie przekracza limitu Twojego Gym Monstera (łącznie 100 albo 120 kg, zależnie od modelu). Gdy potrzebujesz więcej, progres idzie powtórzeniami, krótszą przerwą albo dodatkową serią.
- **Nowy plan po zakończonym:** GM Coach pyta, co zmienić, także w Codexie jako lista z numerami, odświeża ćwiczenia i pokazuje porównanie starego planu z nowym.
- **Limit zapytań Speediance:** mniej zapytań, jedna wspólna pauza na konto i zapis wznawiany od miejsca przerwania, bez duplikatów.
- Plany na redukcję nie są już odrzucane za „brak progresji”, a za długi plan jest skracany do limitu czasu zamiast odrzucany.

### Nowe
- **Ból nie blokuje planu.** Bolesne ruchy są zamieniane na inne na tę samą partię, a w ostateczności na lżejszy, bezbolesny wariant. Przy groźnych objawach GM Coach nadal najpierw kieruje do lekarza.
- **Obwody** z ćwiczeniami z ciężarem i bez, bez zmiany sprzętu, wysokości wyciągów i ławki.
- **Sesja kalibracyjna** dla ćwiczeń bez znanego 1RM, **lżejszy dzień** przy zmęczeniu i krótkie **podsumowanie tygodnia**.
- Progres izolacji, przedramiona i rotacja dodanych ćwiczeń działają teraz domyślnie.

## Nowości w 1.0.744

- **Kopia przed usunięciem:** zanim zniknie zapisany trening albo termin w kalendarzu, GM Coach zapisuje lokalną kopię treningu z terminami i potrafi ją później odtworzyć. Gdy kopii nie da się zrobić, nic nie jest usuwane.
- **Korekta po treningu:** porównuje plan z wykonaniem i proponuje zmianę ciężaru i powtórzeń na następny raz.
- **Opuszczony trening:** znajduje pominiętą sesję i proponuje jej przeniesienie, połączenie albo pominięcie.
- **Szybka zamiana ćwiczenia:** na jeden dzień, w całym treningu albo w całym planie. Podgląd mówi, których terminów to dotyczy.
- **Zmiana samej przerwy** w ćwiczeniu z drop setem znów działa i nie rusza ciężarów.
- **Poprawki:** ćwiczenia na powtórzenia nie zapisują się już jako czasowe, seria dodana przed drop setem dostaje normalną przerwę, podgląd pokazuje różne przerwy seria po serii, a wolne miejsce na dysku jest sprawdzane przed długim zapisem.
- **Od 1.0.736:** ćwiczenia domyślnie zmieniają się między blokami, zapisany plan można bezpiecznie podmienić, długie plany zapisują się w całości, a plany z wiosłowaniem i nartami działają na kontach z wieloma szablonami.

Pełna lista zmian: [wydania](https://github.com/gmcoach-plugin/gmcoach/releases).

## Nowości w 1.0.736

- **Przerwany zapis cyklu można dokończyć:** gdy zapis wielotygodniowego cyklu zatrzyma się w połowie, można go wznowić bez fałszywego błędu „zmieniła się preskrypcja cyklu”.
- **Cały cykl w jednym–dwóch krokach** (`gm_coach_build_cycle`) z automatycznymi poprawkami, rozgrzewką, rozciąganiem i deloadem z poprzedniego planu.
- **Progresja i ciągłość:** progresja między blokami jest sprawdzana pod kątem realności, a dawki, %1RM i ćwiczenia kontynuują poprzedni plan.
- **Rampa rozgrzewkowa z ciężarem** liczona od ciężaru roboczego, zawsze lżejsza od pracy.
- **Konflikty z kalendarzem** wykrywane już w podglądzie, z jasnymi opcjami (inna data startu albo usunięcie kolidujących szablonów po Twojej zgodzie).
- **Pełny plan w tabelach przed zgodą** na zapis.
- **Nowe skille:** korekcja postawy i żywienie; lokalne pomiary ciała i raport postępów.
- **Czytelne nazwy szablonów** po polsku lub angielsku oraz szacunek czasu sesji według modelu Speediance.

## Nowości w 1.0.694

- **Naprawiony błąd** "researchCategories is not iterable" przy planach wielotygodniowych.
- **Brak szczegółów treningów:** gdy Speediance odrzuci szczegóły treningów, plan powstaje dalej z podsumowań, a GM Coach jasno to zaznacza.

## Nowości w 1.0.693

- **Dropsety są teraz zapisywane w planie:** dropset to kolejne serie tego samego ćwiczenia z niższym %1RM lub kg i minimalną przerwą (np. 70% → 65% → 55%), oznaczone w podglądzie „Drop set”.
- **Zasady:** dropsety tylko przy hipertrofii, maksymalnie jeden na trening, można je wyłączyć.
- **Zapisane plany:** odczyt zapisanego planu pokazuje % i kg przy każdej serii.
## Nowości w 1.0.692

- **Instalacja jednym poleceniem** w Codex i Claude (zobacz [Instalacja jednym poleceniem](#instalacja-jednym-poleceniem)).
- **%1RM w Smart RM:** procent jest dobierany automatycznie do celu, widoczny przy każdej serii, może się różnić między seriami jednego ćwiczenia i jest zachowywany przy imporcie i eksporcie.
- **Rozgrzewka:** Smart RM od 50% 1RM; lżejsza rozgrzewka używa Customize.
- **Techniki:** rozgrzewka z ciężarem, superserie i dropsety są dodawane tylko wtedy, gdy pomagają w celu lub czasie.
- **Dane zdrowotne:** GM Coach raz pyta, czy użyć Twoich danych zdrowotnych Speediance; raport zdrowia jest poprawiony (pomiary ciała, sen z fazami, tętno nocne, wiek biologiczny).
- **Tryby oporu:** wskazówka przy wyborze trybów Eccentric i Chain.
- **Szybsze tworzenie planów.**
- **Aktualizatory:** mała paczka aktualizuje wtyczkę bez ponownego pobierania całości.

## Jak działa progresja

GM Coach planuje progresję tydzień po tygodniu na podstawie Twojej historii i sprawdza ją z badaniami przed zapisem.

- **Z tygodnia na tydzień:** każdy tydzień może zmieniać powtórzenia, serie, obciążenie lub %1RM. Plan pokazuje każdą zmianę i porównuje tydzień z poprzednim tygodniem roboczym.
- **RIR (zapas powtórzeń):** planowana liczba powtórzeń, które zostawiasz w zapasie, od 0 do 5. Ustawiany osobno od powtórzeń, nie dotyczy serii czasowych.
- **Automatyczny %1RM w Smart RM:** procent wynika z powtórzeń plus RIR (np. 10 powtórzeń przy RIR 2 daje 70%) i mieści się w zakresie presetu: Gain Muscle 50–90%, Stamina 50–70%, Strength 50–90%. Dla serii można ustawić inny procent, z krótkim uzasadnieniem.
- **Deload:** tydzień deloadu musi zmniejszać planowaną dawkę względem tygodnia roboczego, a jego automatyczny %1RM nigdy nie jest wyższy niż w tygodniu bazowym. Termin dobierany jest indywidualnie, nie sztywno według kalendarza.
- **Twoja historia:** obciążenia i serie pochodzą z wykonanych treningów, odczytywanych tylko za Twoją zgodą. Bez historii GM Coach pyta zamiast zgadywać.
- **Dane zdrowotne (opcjonalnie):** GM Coach raz w rozmowie pyta, czy użyć Twoich danych zdrowotnych Speediance. Po odmowie planuje z historii i Twojej samooceny.
- **Bramka naukowa:** każdy prawdziwy plan przechodzi sprawdzenie z badaniami przed zapisem, chyba że wyłączysz je dla danego planu.

## Obsługiwane aplikacje

| Aplikacja | System | Instrukcja instalacji |
|---|---|---|
| Codex (opcjonalnie ChatGPT przez bezpieczny tunel) | Windows; macOS i Linux eksperymentalnie | [Polski](installer/codex/README-INSTALACJA.md) · [English](installer/codex/README-INSTALL-EN.md) |
| Claude (aplikacja i Claude Code) | Windows; macOS i Linux eksperymentalnie | [Polski](installer/claude/README-CLAUDE.md) · [English](installer/claude/README-CLAUDE-EN.md) |

## Instalacja jednym poleceniem

Wymaga [Node.js 24](https://nodejs.org/). Uruchom polecenia dla swojej aplikacji, potem otwórz nowy czat.

**Codex**

```
codex plugin marketplace add gmcoach-plugin/gmcoach
codex plugin add gm-coach@gm-coach
```

**Claude**

```
claude plugin marketplace add gmcoach-plugin/gmcoach
claude plugin install gm-coach@gm-coach
```

Przy pierwszym uruchomieniu GM Coach pobiera pliki pomocnicze (sprawdzane sumą SHA-256) do folderu użytkownika. Tunel nie jest potrzebny; służy tylko do ChatGPT.
## Szybki start

1. Pobierz instalator dla swojej aplikacji z [najnowszego wydania](https://github.com/gmcoach-plugin/gmcoach/releases/latest).
2. Opcjonalnie porównaj sumę SHA-256 pliku z sumą widoczną w wydaniu.
3. Rozpakuj całe archiwum i uruchom `START-WINDOWS.cmd` (Codex) albo `START-CLAUDE-WINDOWS.cmd` (Claude).
4. Otwórz nowy czat i napisz: *„GM Coach, pomóż mi połączyć moje konto Speediance”.*

Potrzebujesz konta Speediance i urządzenia Gym Monster. Instalację na macOS i Linux, aktualizację oraz odinstalowanie opisuje instrukcja instalacji.

**Urządzenia:** Sprawdzone na GM1 i GM2. GM3: wersja testowa, niesprawdzona.

## Aktualizacja

Użyj aktualizatora dla swojej aplikacji: [Codex](installer/updater/codex/README-AKTUALIZACJA.md) · [Claude](installer/updater/claude/README-CLAUDE-AKTUALIZACJA.md) (wszystkie pliki w [installer/updater](installer/updater)). Aktualizator to mała paczka, nie pobiera wszystkiego od nowa. Przetestowany na Windows; macOS i Linux są eksperymentalne.

## Instalacja ręczna (dla zaawansowanych)

Chcesz zainstalować GM Coach jako zwykły plugin bez instalatora? Zobacz [instalację ręczną](plugin/INSTALL.pl.md).

## Prywatność i bezpieczeństwo

- Hasło Speediance jest przechowywane wyłącznie w systemowym magazynie poświadczeń: Menedżerze poświadczeń Windows, Pęku kluczy macOS albo Secret Service na Linuksie. Nie podawaj go w czacie.
- Plugin odczytuje historię i zmienia dane na koncie tylko po Twojej zgodzie w rozmowie.
- Jeśli instalator pobiera zależności, robi to z oficjalnych źródeł i sprawdza ich sumy kontrolne.

## Zgłaszanie błędów i propozycji

Skorzystaj z [GitHub Issues](https://github.com/gmcoach-plugin/gmcoach/issues/new/choose). Podaj wersję pluginu z lokalnej diagnostyki i nie wklejaj haseł, adresów e-mail, tokenów ani kluczy.

## Wsparcie projektu

GM Coach jest darmowy. Jeśli pomaga Ci w treningu, możesz [wesprzeć go na Ko-fi](https://ko-fi.com/gmcoach).

## Licencja

Darmowy do użytku osobistego, hobbystycznego, edukacyjnego i badawczego na licencji [PolyForm Noncommercial 1.0.0](LICENSE). Użycie komercyjne wymaga zgody autora — napisz w issue. Fragmenty pochodzące z projektów innych autorów na licencji MIT pozostają na ich oryginalnych licencjach (zobacz [plugin/THIRD_PARTY_NOTICES.md](plugin/THIRD_PARTY_NOTICES.md)). Wersje wydane przed tą zmianą pozostają dostępne na licencji MIT.

## Zastrzeżenia

GM Coach to niezależny projekt, niepowiązany ze Speediance, nieautoryzowany ani niesponsorowany przez tę firmę. Gym Monster i Speediance są znakami towarowymi ich właścicieli. Sugestie treningowe nie zastępują porady wykwalifikowanego trenera ani lekarza.
