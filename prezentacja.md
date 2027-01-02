# FRIEND CHAT — ściąga do prezentacji

## Najważniejsze założenia

- **Czas główny: 20 minut.** Każdy ma dokładnie 10 minut własnych fragmentów, łącznie z przypisanym pokazem.
- **Limit całkowity: 30 minut.** Można dodać najwyżej 7 minut materiału i zostawić 2–3 minuty na pytania.
- **Mówcie własnymi słowami:** używajcie poniższych haseł jako przypomnień, nie czytajcie ich jak wypracowania.
- **Osobna ocena:** oboje mówicie bezpośrednio do komisji i każde z Was osobiście prowadzi swoje części. Każde powinno umieć wyjaśnić własny wkład i odpowiedzieć na pytanie o swoją część. Nie przypisujcie sobie nawzajem zadań, których dana osoba nie wykonywała.

## Kolejność wystąpienia — po 10 minut na osobę

### 0:00–1:00 — Dominik: przedstawienie projektu

- Przywitanie, imiona, nazwa **FriendChat**.
- Serwis do poznawania ludzi i rozmów: **czat tekstowy + czat wideo**.
- Zapowiedź: cel, pokaz, technologia, co można rozwinąć.
- **Ekran:** strona główna.

### 1:00–3:00 — Wojciech: potrzeba i cel

- Potrzeba: łatwo zacząć rozmowę z nową osobą, bez wcześniejszego dodawania do znajomych.
- Cel projektu: działający serwis, a nie tylko makieta.
- Dwa sposoby komunikacji: tekst i wideo.
- Bezpieczeństwo użytkowników: zgłoszenia i moderacja.
- **Wiek:** projekt dla osób **18+**.
- Czat tekstowy dostępny jako gość; wideo wymaga zalogowania.

### 3:00–4:00 — Dominik: początki i historia prac

- **272 commity** w historii; od **12.09.2026 do 02.01.2027**.
- Zastrzeżenie: commity obejmują też scalenia i punkty kontrolne, nie 272 oddzielne funkcje ani miarę wkładu.
- **Wrzesień:** początkowa struktura, logowanie/rejestracja, Socket.IO.
- **Październik:** konta, sesje, czat tekstowy, profile, weryfikacja e-mail.
- Mój wkład — Dominik: serwer, konta, komunikacja i logika funkcji.

### 4:00–5:00 — Wojciech: dalszy rozwój i swój wkład

- **Listopad:** wideo, ponowne łączenie, strony pomocy i bezpieczeństwa.
- **Grudzień–styczeń:** zgłoszenia, panel administracyjny, reset hasła, usuwanie kont, mobile, konfiguracja.
- Mój wkład — Wojciech: wygląd i responsywność, interfejs czatu i panelu.
- W historii autora występują warianty `wokek23` i `Wokekel23`.
- Podajcie wyłącznie przykłady własnej pracy, które potraficie opisać konkretnie.

### 5:00–7:00 — Dominik: jak działa aplikacja od strony technicznej

- **EJS** — widoki stron; **Node.js + Express** — serwer i żądania HTTP.
- **Socket.IO** — połączenie na żywo, dobieranie rozmówców, wiadomości i sygnalizacja.
- **Firebase Firestore** — konta, pokoje, wiadomości i zgłoszenia.
- **WebRTC** — przesyłanie audio/wideo między przeglądarkami.
- Schemat do pokazania: przeglądarka → serwer → Firestore; Socket.IO dla zdarzeń; WebRTC dla mediów.
- Ważne rozróżnienie: serwer przekazuje sygnalizację wideo, nie zapisuje strumienia audio/wideo.

### 7:00–8:00 — Wojciech: strona główna

- Pokazać wybór czatu tekstowego i wideo.
- Pokazać nawigację oraz krótko wskazać, gdzie użytkownik loguje się lub zakłada konto.
- Opisać, co widzi gość, a co wymaga logowania.

### 8:00–10:00 — Wojciech: pokaz czatu tekstowego

- Otworzyć czat na **dwóch** przeglądarkach/urządzeniach.
- Kliknąć „New Chat” po obu stronach; pokazać wyszukiwanie i parowanie.
- Wysłać neutralną wiadomość, pokazać zakończenie rozmowy i przycisk zgłoszenia.
- Opisać doświadczenie użytkownika: proste rozpoczęcie, wiadomość, wyjście/nowy rozmówca.
- Nie wysyłać prawdziwego zgłoszenia bez przygotowanych danych testowych.

### 10:00–12:00 — Dominik: co dzieje się w czacie po stronie serwera

- Serwer sprawdza wiadomość, zapisuje ją z numerem kolejności i przekazuje rozmówcy.
- Przy wyjściu/rozłączeniu partner dostaje odpowiedni status.
- Zgłoszenie jest związane z aktywnym pokojem i uczestnikami rozpoznanymi przez serwer.
- **Ograniczenie do uczciwego zaznaczenia:** obecne parowanie odbywa się według trybu tekst/wideo; pełne dopasowanie według preferencji nie jest jeszcze gotowe.

### 12:00–14:00 — Dominik: czat wideo

- Zalogowany użytkownik udziela zgody na kamerę i mikrofon.
- Socket.IO wymienia sygnalizację; WebRTC próbuje zestawić połączenie między przeglądarkami.
- Pokazać podgląd, kontrolkę mikrofonu, ekran rozmowy i wyjście.
- **Warunek:** kamera/mikrofon wymagają **HTTPS lub localhost**.
- **Ograniczenie:** jest STUN, nie ma TURN; niektóre sieci mogą uniemożliwić połączenie. Jeśli drugi użytkownik/HTTPS nie działa — pokazać interfejs i objaśnić przepływ, bez długiego debugowania.

### 14:00–16:00 — Wojciech: konto i odzyskiwanie dostępu

- Pokazać konto demonstracyjne: dane i ustawienia profilu.
- Wymienić: rejestracja, weryfikacja e-mail, zmiana danych, reset hasła, usunięcie konta.
- Ponownie zaznaczyć **18+**.
- W razie pytania: link resetujący hasło jest jednorazowy i ważny **1 godzinę**.
- Nie zmieniać na żywo prawdziwego hasła ani e-maila; nie pokazywać danych prywatnych.

### 16:00–17:00 — Wojciech: panel administracyjny i role

- Pokazać panel, zgłoszenia i — jeśli są testowe dane — historię.
- **3 poziomy:** `0` użytkownik, `1` moderator, `2` administrator.
- Moderator obsługuje zgłoszenia i przegląda dane moderacyjne; administrator dodatkowo zarządza kontami i poziomami.
- Dostęp kontroluje serwer, a nie samo ukrycie linku na stronie.

### 17:00–18:00 — Dominik: dane i odpowiedzialność

- Wiadomości tekstowe są zapisywane w Firestore i dostępne moderatorom.
- Z rozmowami zapisywane są też dane techniczne, m.in. IP i informacje o przeglądarce.
- **12 miesięcy:** przyjęty okres przechowywania zakończonych rozmów i zamkniętych zgłoszeń.
- Podkreślić: to założenie operacyjne; przed produkcyjnym wdrożeniem wymaga weryfikacji prawnej.
- Demo wyłącznie na kontach i treściach testowych.

### 18:00–18:30 — Wojciech: perspektywa użytkownika i bezpieczeństwo

- Zgłoszenia i moderacja pomagają reagować, ale nie gwarantują braku nadużyć.
- Użytkownik powinien wiedzieć, że wiadomości tekstowe mogą być dostępne moderatorom.
- Dbałość o prywatność jest ważną częścią projektu, nie tylko dodatkiem do wyglądu.

### 18:30–19:00 — Dominik: ograniczenia techniczne

- Wideo nie jest zapisywane jako strumień przez serwer aplikacji.
- Jakość połączenia zależy od sieci; brak TURN ogranicza niezawodność.
- Następne kroki: TURN, rzeczywiste dopasowanie preferencji, testy i weryfikacja zasad danych.

### 19:00–19:30 — Wojciech: własne podsumowanie

- Jedno zdanie: jaki problem rozwiązujemy i co użytkownik potrafi zrobić w FriendChat.
- Podkreślić swój konkretny wkład w interfejs/UX oraz co udało się pokazać.

### 19:30–20:00 — Dominik: własne podsumowanie i przekazanie do pytań

- Podkreślić swój konkretny wkład techniczny i najważniejsze działające elementy.
- Wskazać jeden realny kierunek dalszego rozwoju.
- Podziękować i zaprosić komisję do pytań.

## Równe szanse w trakcie wystąpienia

- Trzymajcie się przydzielonych przedziałów — każdy ma **10 minut**. Nie przejmujcie sobie nawzajem odpowiedzi ani pokazu.
- Każde powinno samodzielnie objaśnić swoją część, nie tylko klikać, gdy drugie mówi.
- Przy pytaniach odpowiada osoba, której temat dotyczy; druga może dopowiedzieć krótko. W razie pytań ogólnych zmieniajcie się w pierwszej odpowiedzi.
- Dodatki wybierajcie naprzemiennie. Żeby zachować równowagę, wybierzcie podobną liczbę minut dla każdej osoby.

## Dodatki, jeśli zostanie czas

| Czas | Temat | Kto prowadzi | Kiedy |
|---|---|---|---|
| 1–2 min | Rejestracja, weryfikacja e-mail, reset hasła | Wojciech | Po koncie |
| 1 min | Widok mobilny i responsywność | Wojciech | Przy stronie głównej |
| 1–2 min | Szczegóły zgłoszenia, statusy, historia | Dominik | Po panelu, na danych testowych |
| 1 min | Rozłączenie partnera i ponowne wyszukiwanie | Dominik | Po pokazie czatu |
| 1 min | Rozwój: TURN, dopasowanie preferencji, tłumaczenia, testy | Oboje po 30 sek. | Przy podsumowaniu |

Maksymalny wariant: **20 min podstawy + do 7 min dodatków + 2–3 min pytań = 29–30 min**.

## Przygotowanie techniczne — krótka lista

- Uruchomić serwer: `node node/server.js`; otworzyć `http://localhost:3000`.
- Sprawdzić czat na dwóch przeglądarkach/urządzeniach.
- Przygotować konto testowe i — jeśli pokazujecie panel — testowego moderatora/administratora.
- Wideo wcześniej przetestować na HTTPS, z kamerą, mikrofonem i drugim użytkownikiem.
- Zamknąć karty z prywatnymi danymi; nie pokazywać prawdziwych haseł, tokenów, kluczy ani rozmów.
- Przy awarii przejść do przygotowanego zrzutu ekranu lub objaśnić przepływ; nie udawać udanego pokazu.
