# FRIEND CHAT
Projekt na obronę praktyk pt. FRIEND CHAT to platforma internetowa do poznawania i rozmawiania z nowymi osobami.

## OPIS
FRIEND CHAT to platforma internetowa do znajdowania przyjaciół i partnerów do rozmów, skierowana wyłącznie do osób pełnoletnich. Serwis oferuje przestrzeń do komunikacji prywatnej, grupowej oraz wideo. Platforma umożliwia nawiązywanie kontaktów i rozmowy z nieznajomymi na dowolne tematy. Jej głównym celem jest pomoc w przełamywaniu barier społecznych oraz językowych, dzięki możliwości prowadzenia konwersacji z ludźmi z całego świata.

## DZIAŁANIE
### ŁĄCZENIE
1. Wysłanie żądania na serwer
2. Analiza preferencji i informacji
3. Dodanie do kolejki
4. Sprawdzanie kolejki i parowanie
5. Wysłanie informacji i połączenie sesji użytkowników

### KOMUNIKACJA
1. Wysłanie wiadomości do serwera
2. Weryfikacja wiadomości
3. Transakcyjny zapis wiadomości w podkolekcji pokoju z numerem kolejności
4. Przesłanie do użytkownika/-ów
5. Wyświetlenie otrzymanej treści w interfejsie

Zapisane pokoje, wiadomości i dane połączenia są dostępne moderatorom w panelu
administracyjnym. Zgłoszenie można wysłać podczas aktywnego czatu; zawiera ono
cel ustalony przez serwer, a przy zgłoszeniu wiadomości także jej zapisaną treść.
Wymagane indeksy zapytań Firestore znajdują się w `firestore.indexes.json` i
muszą być wdrożone do projektu Firebase.
Zamknięte pokoje są usuwane po 12 miesiącach od zakończenia, a zamknięte
zgłoszenia po 12 miesiącach od zamknięcia. Otwarte zgłoszenia pozostają do czasu
rozpatrzenia. Okresy te są założeniem operacyjnym i wymagają weryfikacji pod
względem konkretnych danych i wymogów prawnych.

### POZIOMY UPRAWNIEŃ
- `0` — konto użytkownika bez dostępu do panelu i administracyjnych API.
- `1` — moderator; dostęp do czatów, wiadomości, zgłoszeń i kont poziomu `0`.
- `2` — administrator; może zarządzać kontami wszystkich poziomów i zmieniać
  poziomy uprawnień.
W środowisku produkcyjnym wymagany jest własny, tajny `SESSION_SECRET`.
Dozwolone domeny strony można skonfigurować przez `ALLOWED_ORIGINS`
(lista adresów origin rozdzielona przecinkami, np.
`https://friendchat.space,https://admin.friendchat.space`). Gdy zmienna nie jest
ustawiona, aplikacja używa adresu `APP_URL`.
Przed wdrożeniem sprawdź istniejące wartości `permissions`: starsza rejestracja
ustawiała `1` każdemu nowemu kontu, a aplikacja nie zmienia automatycznie
istniejących rekordów.

Na stronie logowania można poprosić o link do resetu hasła. Link jest ważny
przez godzinę i może być użyty tylko raz; w środowisku lokalnym ustaw opcjonalne
`APP_URL`, aby link w wiadomości prowadził do lokalnego adresu aplikacji
(domyślnie `https://friendchat.space`).

### ROZMOWA WIDEO
1. Po kliknięciu „New Chat” przeglądarka prosi o dostęp do kamery i mikrofonu.
2. Użytkownik trafia do kolejki wideo, oddzielnej od kolejki czatu tekstowego.
3. Socket.IO przekazuje między sparowanymi użytkownikami ofertę, odpowiedź i kandydatów ICE.
4. WebRTC zestawia połączenie audio/wideo między przeglądarkami; serwer aplikacji nie odbiera ani nie zapisuje mediów rozmowy.

Dostęp do kamery i mikrofonu wymaga bezpiecznego kontekstu (HTTPS lub localhost). Konfiguracja zawiera publiczny serwer STUN, ale nie serwer TURN, więc niektóre sieci mogą uniemożliwić zestawienie połączenia.

### IDENTYFIKATOR POŁĄCZENIA SOCKET.IO
Serwer przechowuje własny identyfikator aplikacyjny w `socket.data.connectionId`:

- zalogowany użytkownik otrzymuje swoje `session.userId`,
- niezalogowany użytkownik otrzymuje identyfikator w formacie `socket_<socket.id>`.

`socket.id` pozostaje transportowym identyfikatorem Socket.IO i nie jest nadpisywany.
Jeśli dla zalogowanego użytkownika pojawi się nowe połączenie, serwer rozłącza
poprzednie i przypisuje użytkownika do nowego. Dzięki temu odświeżenie strony
nie blokuje ponownego połączenia. Poprzedni czat zostaje zakończony, a partner
otrzymuje informację o opuszczeniu rozmowy. Po stronie przeglądarki identyfikator
aplikacyjny jest dostępny jako `socket.connectionId` po zdarzeniu `connectionId`.

Klient Socket.IO domyślnie łączy się z tym samym adresem, z którego otwarto
stronę, zaczynając od pollingu i próbując przejść na WebSocket. Lokalnie na
Windowsie uruchom backend Node na porcie 3000 (`node node/server.js`) i otwórz
`http://localhost:3000`. Samo `http://localhost` może wyświetlić statyczny
plik `index.html` zamiast aplikacji EJS, dopóki Apache nie zostanie
skonfigurowany jako proxy stron do Node.
Na serwerze Linux klient używa domeny strony, a Apache przekazuje `/socket.io/`
do Node. Reguła w `.htaccess` wymaga włączonych modułów `mod_rewrite`,
`mod_proxy`, `mod_proxy_http` i `mod_proxy_wstunnel`. Jeśli używasz Nginx,
skonfiguruj proxy dla `/socket.io/` z HTTP/1.1 oraz nagłówkami `Upgrade` i
`Connection`. Backend powinien nasłuchiwać na porcie 3000 albo port Node i
odpowiednie reguły proxy muszą być zgodne. Połączenie z osobną domeną frontendu
wymaga osobnej konfiguracji adresu Socket.IO i CORS.

## WERSJE PROGRAMÓW
- NodeJS: **v26.8.2**
- NPM: **12.0.2**

## PACZKI NPM
- bcryptjs@3.0.3
- cors@2.8.6
- dotenv@17.4.2
- ejs@6.0.1
- express-session@1.19.0
- express@5.2.1
- firebase-admin@14.5.0
- nodemailer@10.0.14
- socket.io@4.8.3
