// Vertex.exe: una finestra con l'interfaccia di Vertex. Avvia il programma (Node, nella cartella "programma" qui accanto), lo mostra e lo chiude quando si esce.
// È la stessa cosa dell'app per Mac (motore/macos/app/Vertex.m). L'interfaccia è quella del browser, disegnata da WebView2, la parte di Edge che Windows 11 ha di serie.
// Dove WebView2 manca (qualche Windows 10) l'interfaccia si apre nel browser, e questa finestra resta come interruttore.
#include <windows.h>
#include <windowsx.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <winhttp.h>
#include <wrl.h>
#include <atomic>
#include <string>
#include <thread>
#include "WebView2.h"
#include "WebView2EnvironmentOptions.h"
using namespace Microsoft::WRL;
using std::string; using std::wstring;

namespace {
enum { PRONTO = WM_APP + 1, FINITO, MUTO, RIPARTI };              // messaggi dai fili di attesa: wParam è il giro a cui si riferiscono
enum { T_BASTA = 1, T_POSTO, T_ANCORA };                                  // orologi
enum { V_BROWSER = 0x10, V_DATI = 0x20 };                         // voci nel menu della barra del titolo
const wchar_t CLASSE[] = L"VertexFinestra", PORTA[] = L"VertexPorta";

HWND finestra; HINSTANCE questo; HFONT carattere; UINT dpi = 96; int porta = 47800; wstring base, qui, dati, avviso; bool inglese, scuro, esco, aperto, nelBrowser, pronta;
COLORREF fondo, testo; HANDLE programma, filo; std::atomic<int> giro;
ComPtr<ICoreWebView2Controller> quadro; ComPtr<ICoreWebView2> pagina;

const wchar_t * T(const wchar_t * it, const wchar_t * en) { return inglese ? en : it; }
wstring variabile(const wchar_t * n) { wchar_t b[2048]; DWORD k = GetEnvironmentVariableW(n, b, 2048); return k && k < 2048 ? wstring(b, k) : L""; }
wstring larga(const string & s) { int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0); wstring w(n, 0); MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), w.data(), n); return w; }
string leggi(const wstring & f) {
    string s; HANDLE h = CreateFileW(f.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr); if (h == INVALID_HANDLE_VALUE) return s;
    char b[8192]; DWORD n; while (s.size() < 4000000 && ReadFile(h, b, sizeof b, &n, nullptr) && n) s.append(b, n); CloseHandle(h); return s;
}
/** Il valore di una voce di settings.json: basta per le due che servono qui, parole semplici. */
string voce(const string & json, const char * nome) { size_t i = json.find("\"" + string(nome) + "\""); if (i == string::npos || (i = json.find(':', i)) == string::npos || (i = json.find('"', i)) == string::npos) return ""; size_t f = json.find('"', i + 1); return f == string::npos ? "" : json.substr(i + 1, f - i - 1); }
bool temaScuroDiWindows() { DWORD v = 1, n = sizeof v; RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &v, &n); return !v; }
void apri(const wstring & u) { ShellExecuteW(finestra, L"open", u.c_str(), nullptr, nullptr, SW_SHOWNORMAL); }
bool inizia(const wstring & s, const wchar_t * p) { return _wcsnicmp(s.c_str(), p, wcslen(p)) == 0; }
/** Fuori dalla finestra si aprono solo pagine e indirizzi di posta: mai file o altri programmi. */
void fuori(const wstring & u) { if (inizia(u, L"https://") || inizia(u, L"http://") || inizia(u, L"mailto:")) apri(u); }

// ---- aspetto ----
void colora(COLORREF f) {
    fondo = f; scuro = GetRValue(f) * 3 + GetGValue(f) * 6 + GetBValue(f) < 1280; testo = scuro ? RGB(214, 234, 247) : RGB(12, 54, 80);
    BOOL s = scuro; DwmSetWindowAttribute(finestra, 20, &s, sizeof s); DwmSetWindowAttribute(finestra, 35, &fondo, sizeof fondo); DwmSetWindowAttribute(finestra, 36, &testo, sizeof testo); // barra del titolo: su Windows 10 vale solo chiaro o scuro
    if (quadro) { ComPtr<ICoreWebView2Controller2> q; if (SUCCEEDED(quadro.As(&q))) q->put_DefaultBackgroundColor({ 255, GetRValue(f), GetGValue(f), GetBValue(f) }); } InvalidateRect(finestra, nullptr, TRUE);
}
void scrivi(const wchar_t * t) { avviso = t; InvalidateRect(finestra, nullptr, TRUE); }
void mostra(bool si) { pronta = si; if (quadro) quadro->put_IsVisible(si && !IsIconic(finestra)); InvalidateRect(finestra, nullptr, TRUE); }
void nuovoCarattere() { if (carattere) DeleteObject(carattere); carattere = CreateFontW(-MulDiv(15, dpi, 96), 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI"); }
void disegna() {
    PAINTSTRUCT p; HDC d = BeginPaint(finestra, &p); RECT r; GetClientRect(finestra, &r); HBRUSH b = CreateSolidBrush(fondo); FillRect(d, &r, b); DeleteObject(b);
    if (!pronta) { SelectObject(d, carattere); SetBkMode(d, TRANSPARENT); SetTextColor(d, testo); InflateRect(&r, -MulDiv(40, dpi, 96), 0); RECT m = r; DrawTextW(d, avviso.c_str(), -1, &m, DT_CENTER | DT_WORDBREAK | DT_CALCRECT); int h = m.bottom - m.top; r.top = (r.bottom - h) / 2; r.bottom = r.top + h; DrawTextW(d, avviso.c_str(), -1, &r, DT_CENTER | DT_WORDBREAK); }
    EndPaint(finestra, &p);
}
wstring postoFile() { return dati + L"\\finestra\\posto.txt"; }
void ricordaPosto() {
    WINDOWPLACEMENT w = { sizeof w }; if (!GetWindowPlacement(finestra, &w)) return; char b[120]; RECT r = w.rcNormalPosition; int n = wsprintfA(b, "%d %d %d %d %d", r.left, r.top, r.right, r.bottom, w.showCmd == SW_SHOWMAXIMIZED || (w.showCmd == SW_SHOWMINIMIZED && w.flags & WPF_RESTORETOMAXIMIZED));
    HANDLE h = CreateFileW(postoFile().c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr); if (h == INVALID_HANDLE_VALUE) return; DWORD k; WriteFile(h, b, n, &k, nullptr); CloseHandle(h);
}
void mettiAlPosto() {
    WINDOWPLACEMENT w = { sizeof w }; RECT & r = w.rcNormalPosition; int g = 0; string s = leggi(postoFile());
    // Se lo schermo di allora non c'è più si torna al centro.
    if (sscanf_s(s.c_str(), "%ld %ld %ld %ld %d", &r.left, &r.top, &r.right, &r.bottom, &g) == 5 && r.right - r.left > 200 && r.bottom - r.top > 200 && MonitorFromRect(&r, MONITOR_DEFAULTTONULL)) { w.showCmd = g ? SW_SHOWMAXIMIZED : SW_SHOWNORMAL; SetWindowPlacement(finestra, &w); return; }
    MONITORINFO m = { sizeof m }; GetMonitorInfoW(MonitorFromWindow(finestra, MONITOR_DEFAULTTOPRIMARY), &m); int lw = m.rcWork.right - m.rcWork.left, lh = m.rcWork.bottom - m.rcWork.top, W = min(MulDiv(1240, dpi, 96), lw * 94 / 100), H = min(MulDiv(820, dpi, 96), lh * 94 / 100);
    SetWindowPos(finestra, nullptr, m.rcWork.left + (lw - W) / 2, m.rcWork.top + (lh - H) / 2, W, H, SWP_NOZORDER); ShowWindow(finestra, SW_SHOWNORMAL);
}

// ---- il programma ----
/** Risponde Vertex su questa porta? Aspetta al massimo "ms". */
bool risponde(int ms) {
    bool si = false; HINTERNET s = WinHttpOpen(L"Vertex", WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0), c = s ? WinHttpConnect(s, L"127.0.0.1", (INTERNET_PORT)porta, 0) : nullptr, q = c ? WinHttpOpenRequest(c, L"GET", L"/api/state", nullptr, nullptr, nullptr, 0) : nullptr;
    if (s) WinHttpSetTimeouts(s, ms, ms, ms, ms);
    if (q && WinHttpSendRequest(q, nullptr, 0, nullptr, 0, 0, 0) && WinHttpReceiveResponse(q, nullptr)) { char b[512]; DWORD n = 0; if (WinHttpReadData(q, b, sizeof b, &n)) si = string(b, n).find("\"app\":\"vertex\"") != string::npos; }
    if (q) WinHttpCloseHandle(q); if (c) WinHttpCloseHandle(c); if (s) WinHttpCloseHandle(s); return si;
}
void guasto(const wchar_t * perche);
void avvia() {
    int g = ++giro; aperto = false; scrivi(T(L"Avvio Vertex…", L"Starting Vertex…")); mostra(false);
    wstring p = qui + L"\\programma", nodo = p + L"\\node\\node.exe", riga = L"\"" + nodo + L"\" \"" + p + L"\\bin\\vertex.js\" server", reg = dati + L"\\logs\\app.log"; SHCreateDirectoryExW(nullptr, (dati + L"\\logs").c_str(), nullptr);
    // Il programma tiene un capo del filo: se questa finestra si chiude, anche male, se ne accorge e si chiude da solo, dopo aver salvato.
    SECURITY_ATTRIBUTES sa = { sizeof sa, nullptr, TRUE }; HANDLE legge = nullptr, scrive = nullptr; if (!CreatePipe(&legge, &scrive, &sa, 0)) return guasto(L"CreatePipe"); SetHandleInformation(scrive, HANDLE_FLAG_INHERIT, 0);
    HANDLE registro = CreateFileW(reg.c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_DELETE, &sa, CREATE_ALWAYS, 0, nullptr); if (registro == INVALID_HANDLE_VALUE) registro = CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, nullptr);
    // Al programma passano solo questi due capi, e nient'altro di ciò che la finestra tiene aperto.
    HANDLE passa[] = { legge, registro }; SIZE_T n = 0; InitializeProcThreadAttributeList(nullptr, 1, 0, &n); string spazio(n, 0); auto lista = (LPPROC_THREAD_ATTRIBUTE_LIST)spazio.data(); InitializeProcThreadAttributeList(lista, 1, 0, &n); UpdateProcThreadAttribute(lista, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, passa, sizeof passa, nullptr, nullptr);
    STARTUPINFOEXW si = {}; si.StartupInfo.cb = sizeof si; si.StartupInfo.dwFlags = STARTF_USESTDHANDLES; si.StartupInfo.hStdInput = legge; si.StartupInfo.hStdOutput = si.StartupInfo.hStdError = registro; si.lpAttributeList = lista;
    PROCESS_INFORMATION pi = {}; wstring casa = variabile(L"USERPROFILE"); BOOL ok = CreateProcessW(nodo.c_str(), riga.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT, nullptr, casa.empty() ? nullptr : casa.c_str(), &si.StartupInfo, &pi); DWORD errore = GetLastError();
    DeleteProcThreadAttributeList(lista); CloseHandle(legge); CloseHandle(registro);
    if (!ok && (errore == ERROR_FILE_NOT_FOUND || errore == ERROR_PATH_NOT_FOUND)) { CloseHandle(scrive); return guasto(T(L"Mancano dei file di Vertex: forse li ha tolti l'antivirus. Installalo di nuovo, i modelli e le chat restano.", L"Some Vertex files are missing: an antivirus may have removed them. Install it again, models and chats are kept.")); }
    if (!ok) { CloseHandle(scrive); wchar_t m[600]; if (!FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, nullptr, errore, 0, m, 600, nullptr)) wsprintfW(m, L"%lu", errore); return guasto((wstring(L"node.exe: ") + m).c_str()); }
    CloseHandle(pi.hThread); programma = pi.hProcess; filo = scrive; HANDLE h = nullptr; DuplicateHandle(GetCurrentProcess(), programma, GetCurrentProcess(), &h, 0, FALSE, DUPLICATE_SAME_ACCESS);
    std::thread([g, h] { WaitForSingleObject(h, INFINITE); DWORD e = 1; GetExitCodeProcess(h, &e); CloseHandle(h); PostMessageW(finestra, FINITO, g, e); }).detach();
    // La prima volta l'antivirus legge tutti i file: su un PC lento può volerci un minuto.
    std::thread([g] { ULONGLONG da = GetTickCount64(); while (giro == g) { if (risponde(5000)) { PostMessageW(finestra, PRONTO, g, 0); return; } if (GetTickCount64() - da > 90000) { PostMessageW(finestra, MUTO, g, 0); return; } Sleep(100); } }).detach();
}
/** Se Vertex era già aperto dal terminale il programma finisce subito con esito 0: si usa quello, e uscendo non lo si chiude.
 *  Se poi quello si chiude la finestra resterebbe vuota: ogni tre secondi si guarda se c'è ancora, e al secondo silenzio si riparte da soli. */
void sorveglia() { int g = giro; std::thread([g] { for (int muti = 0; giro == g; Sleep(3000)) { muti = risponde(20000) ? 0 : muti + 1; if (muti >= 2) { PostMessageW(finestra, RIPARTI, g, 0); return; } } }).detach(); }
void lascia() { if (filo) { CloseHandle(filo); filo = nullptr; } }
void dimentica() { if (programma) { CloseHandle(programma); programma = nullptr; } }
void vai() { if (!aperto || esco) return; if (pagina) pagina->Navigate(base.c_str()); else if (nelBrowser) { scrivi(T(L"Vertex è aperto nel browser.\n\nTieni aperta questa finestra: chiudendola si chiude Vertex.\nFai clic qui per riaprire la pagina.", L"Vertex is open in your browser.\n\nKeep this window open: closing it closes Vertex.\nClick here to open the page again.")); apri(base); } }
void guasto(const wchar_t * perche) {
    if (esco) return; ++giro; esco = true; mostra(false); string r = leggi(dati + L"\\logs\\app.log"); while (!r.empty() && (unsigned char)r.back() <= ' ') r.pop_back(); wstring coda = larga(r); if (coda.size() > 600) coda = coda.substr(coda.size() - 600);
    wstring corpo = wstring(perche) + L"\n\n" + coda; const TASKDIALOG_BUTTON b[] = { { 100, T(L"Riprova", L"Try again") }, { 101, T(L"Esci", L"Quit") } }; TASKDIALOGCONFIG c = { sizeof c }; c.hwndParent = finestra; c.pszWindowTitle = L"Vertex"; c.pszMainIcon = TD_WARNING_ICON; c.dwFlags = TDF_POSITION_RELATIVE_TO_WINDOW | TDF_ALLOW_DIALOG_CANCELLATION | TDF_SIZE_TO_CONTENT;
    c.pszMainInstruction = T(L"Vertex non è partito o si è fermato", L"Vertex did not start, or it stopped"); c.pszContent = corpo.c_str(); c.cButtons = 2; c.pButtons = b; int scelta = 0; TaskDialogIndirect(&c, &scelta, nullptr, nullptr);
    lascia(); if (programma) { if (WaitForSingleObject(programma, 5000) == WAIT_TIMEOUT) TerminateProcess(programma, 1); dimentica(); }
    if (scelta == 100) { esco = false; avvia(); } else DestroyWindow(finestra);
}
/** Si esce: il programma salva la memoria della chat e chiude il motore. Di solito meno di un secondo, al massimo 20. */
void chiudi() {
    if (esco) return; esco = true; ricordaPosto(); if (!programma) { DestroyWindow(finestra); return; }
    scrivi(T(L"Salvo e chiudo…", L"Saving and closing…")); mostra(false); lascia(); SetTimer(finestra, T_BASTA, 22000, nullptr);
}

// ---- la pagina ----
/** La pagina dice il colore del suo fondo e la lingua, così la barra del titolo e gli avvisi la seguono anche quando si cambiano dalle impostazioni. */
const wchar_t SPIA[] = LR"js((() => { if (window !== top) return; const di = () => { if (document.body) chrome.webview.postMessage(getComputedStyle(document.body).backgroundColor + "|" + document.documentElement.lang); };
new MutationObserver(di).observe(document, { subtree: true, childList: false, attributes: true, attributeFilter: ["data-tema", "lang"] }); matchMedia("(prefers-color-scheme: dark)").addEventListener("change", di); addEventListener("load", di); })())js";
wstring prendi(LPWSTR p) { wstring s = p ? p : L""; CoTaskMemFree(p); return s; }
bool nostra(const wstring & u) { return u.compare(0, base.size(), base) == 0; }
void senzaPagina() { quadro.Reset(); pagina.Reset(); nelBrowser = true; vai(); }
void creaPagina();
void prepara() {
    ComPtr<ICoreWebView2Settings> i; pagina->get_Settings(&i); i->put_IsStatusBarEnabled(FALSE); i->put_AreDevToolsEnabled(FALSE); i->put_AreHostObjectsAllowed(FALSE);
    // Niente moduli o password da ricordare, e nessun indirizzo da far controllare a Microsoft: qui dentro c'è solo la pagina di Vertex.
    ComPtr<ICoreWebView2Settings4> i4; if (SUCCEEDED(i.As(&i4))) { i4->put_IsGeneralAutofillEnabled(FALSE); i4->put_IsPasswordAutosaveEnabled(FALSE); } ComPtr<ICoreWebView2Settings6> i6; if (SUCCEEDED(i.As(&i6))) i6->put_IsSwipeNavigationEnabled(FALSE); ComPtr<ICoreWebView2Settings8> i8; if (SUCCEEDED(i.As(&i8))) i8->put_IsReputationCheckingRequired(FALSE);
    pagina->AddScriptToExecuteOnDocumentCreated(SPIA, nullptr); EventRegistrationToken t;
    pagina->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>([](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs * a) {
        LPWSTR p = nullptr; if (FAILED(a->TryGetWebMessageAsString(&p))) return S_OK; wstring m = prendi(p); int r, g, b; if (swscanf_s(m.c_str(), L"rgb(%d, %d, %d)", &r, &g, &b) == 3) colora(RGB(r, g, b)); size_t k = m.rfind(L'|'); if (k != wstring::npos && k + 1 < m.size()) inglese = m.compare(k + 1, 2, L"it") != 0; return S_OK; }).Get(), &t);
    // Dentro la finestra resta solo Vertex: i collegamenti ad altri siti si aprono nel browser.
    pagina->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs * a) {
        LPWSTR p = nullptr; a->get_Uri(&p); wstring u = prendi(p); if (nostra(u) || inizia(u, L"about:") || inizia(u, L"blob:")) return S_OK; BOOL voluta = FALSE; a->get_IsUserInitiated(&voluta); a->put_Cancel(TRUE); if (voluta) fuori(u); return S_OK; }).Get(), &t);
    pagina->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs * a) { LPWSTR p = nullptr; a->get_Uri(&p); a->put_Handled(TRUE); fuori(prendi(p)); return S_OK; }).Get(), &t);
    pagina->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>([](ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs * a) { BOOL ok = FALSE; a->get_IsSuccess(&ok); if (ok && aperto && !esco) { bool prima = !pronta; mostra(true); if (prima && GetForegroundWindow() == finestra) quadro->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC); } else if (!ok && !pronta && !esco) SetTimer(finestra, T_ANCORA, 1000, nullptr); return S_OK; }).Get(), &t);
    // Gli avvisi di Windows a lavoro finito li ha già chiesti l'utente nelle impostazioni di Vertex: niente seconda domanda. Il resto è rifiutato, la pagina non lo usa.
    pagina->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>([](ICoreWebView2 *, ICoreWebView2PermissionRequestedEventArgs * a) { LPWSTR p = nullptr; a->get_Uri(&p); COREWEBVIEW2_PERMISSION_KIND k; a->get_PermissionKind(&k); a->put_State(nostra(prendi(p)) && (k == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS || k == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ) ? COREWEBVIEW2_PERMISSION_STATE_ALLOW : COREWEBVIEW2_PERMISSION_STATE_DENY); return S_OK; }).Get(), &t);
    pagina->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>([](ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs * a) { COREWEBVIEW2_PROCESS_FAILED_KIND k; a->get_ProcessFailedKind(&k); if (k == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) { quadro.Reset(); pagina.Reset(); if (!esco) creaPagina(); } else if (k == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) pagina->Reload(); return S_OK; }).Get(), &t);
}
void creaPagina() {
    auto o = Make<CoreWebView2EnvironmentOptions>(); o->put_Language(inglese ? L"en-US" : L"it-IT"); o->put_IsCustomCrashReportingEnabled(TRUE); // i resoconti di un crollo restano sul computer
    HRESULT h = CreateCoreWebView2EnvironmentWithOptions(nullptr, (dati + L"\\finestra").c_str(), o.Get(), Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([](HRESULT r, ICoreWebView2Environment * e) {
        if (FAILED(r) || !e) { senzaPagina(); return S_OK; }
        HRESULT k = e->CreateCoreWebView2Controller(finestra, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([](HRESULT r2, ICoreWebView2Controller * c) {
            if (FAILED(r2) || !c) { if (!esco) senzaPagina(); return S_OK; } quadro = c; quadro->get_CoreWebView2(&pagina); RECT b; GetClientRect(finestra, &b); quadro->put_Bounds(b); quadro->put_IsVisible(FALSE); colora(fondo); prepara(); vai(); return S_OK; }).Get());
        if (FAILED(k)) senzaPagina(); return S_OK; }).Get());
    if (FAILED(h)) senzaPagina();
}

LRESULT CALLBACK tratta(HWND w, UINT m, WPARAM a, LPARAM b) {
    switch (m) {
    case PRONTO: if ((int)a == giro && !esco) { aperto = true; vai(); } return 0;
    case MUTO: if ((int)a == giro && !esco && !aperto) guasto(T(L"Il programma non risponde.", L"The program is not responding.")); return 0;
    case RIPARTI: if ((int)a == giro && !esco && !programma) avvia(); return 0;
    case FINITO:
        if (esco) { if (programma && (int)a == giro) DestroyWindow(w); return 0; } if ((int)a != giro) return 0; dimentica(); lascia();
        if (b == 0) sorveglia(); else { aperto = false; guasto(T(L"Il programma si è chiuso.", L"The program closed.")); } return 0;
    case WM_TIMER: if (a == T_BASTA) DestroyWindow(w); else if (a == T_ANCORA) { KillTimer(w, T_ANCORA); if (!pronta) vai(); } else if (a == T_POSTO) { KillTimer(w, T_POSTO); if (!esco && !IsIconic(w)) ricordaPosto(); } return 0;
    case WM_CLOSE: chiudi(); return 0;
    // Il PC si spegne: si chiude il filo e si aspetta quanto Windows concede, così la chat resta salvata.
    case WM_QUERYENDSESSION: return TRUE;
    case WM_ENDSESSION: if (a) { esco = true; ricordaPosto(); lascia(); if (programma) WaitForSingleObject(programma, 4500); } return 0;
    case WM_SIZE: if (quadro) { RECT r = { 0, 0, GET_X_LPARAM(b), GET_Y_LPARAM(b) }; if (a == SIZE_MINIMIZED) quadro->put_IsVisible(FALSE); else { quadro->put_Bounds(r); quadro->put_IsVisible(pronta); } } InvalidateRect(w, nullptr, TRUE); SetTimer(w, T_POSTO, 800, nullptr); return 0;
    case WM_MOVE: if (quadro) quadro->NotifyParentWindowPositionChanged(); SetTimer(w, T_POSTO, 800, nullptr); return 0;
    case WM_SETFOCUS: if (quadro && pronta) quadro->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC); return 0;
    case WM_LBUTTONUP: if (nelBrowser && aperto) apri(base); return 0;
    case WM_GETMINMAXINFO: ((MINMAXINFO *)b)->ptMinTrackSize = { MulDiv(420, dpi, 96), MulDiv(420, dpi, 96) }; return 0;
    case WM_DPICHANGED: { dpi = HIWORD(a); nuovoCarattere(); RECT * r = (RECT *)b; SetWindowPos(w, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE); return 0; }
    case WM_SYSCOMMAND: if ((a & 0xfff0) == V_BROWSER) { if (aperto) apri(base); return 0; } if ((a & 0xfff0) == V_DATI) { ShellExecuteW(w, L"explore", dati.c_str(), nullptr, nullptr, SW_SHOWNORMAL); return 0; } break;
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: disegna(); return 0;
    case WM_DESTROY: ++giro; if (quadro) quadro->Close(); quadro.Reset(); pagina.Reset(); PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(w, m, a, b);
}
/** Se la finestra c'è già la si porta davanti: due sulla stessa porta non servono. */
bool giaAperta() {
    for (int k = 0; k < 20; k++, Sleep(100)) { HWND w = nullptr; while ((w = FindWindowExW(nullptr, w, CLASSE, nullptr)) != nullptr) if ((INT_PTR)GetPropW(w, PORTA) == porta) { if (IsIconic(w)) ShowWindow(w, SW_RESTORE); SetForegroundWindow(w); return true; } } return false;
}
}

int WINAPI wWinMain(HINSTANCE h, HINSTANCE, PWSTR, int) {
    questo = h; SetDllDirectoryW(L""); SetCurrentProcessExplicitAppUserModelID(L"Vertex.Vertex"); CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    wchar_t f[MAX_PATH * 4]; GetModuleFileNameW(nullptr, f, MAX_PATH * 4); qui = f; qui.resize(qui.rfind(L'\\'));
    // Le stesse variabili del programma (src/config.ts, src/server.ts), che servono alle prove.
    wstring p = variabile(L"VERTEX_PORT"); if (_wtoi(p.c_str()) > 0) porta = _wtoi(p.c_str()); base = L"http://127.0.0.1:" + std::to_wstring(porta) + L"/"; dati = variabile(L"VERTEX_DATA"); if (dati.empty()) dati = variabile(L"LOCALAPPDATA") + L"\\Vertex"; SetEnvironmentVariableW(L"VERTEX_APP", L"1");
    string imp = leggi(dati + L"\\settings.json"), l = voce(imp, "lingua"), tema = voce(imp, "tema"); wstring vl = variabile(L"VERTEX_LINGUA"); if (!vl.empty()) l = vl == L"it" ? "it" : "en"; wchar_t loc[LOCALE_NAME_MAX_LENGTH] = L""; GetUserDefaultLocaleName(loc, LOCALE_NAME_MAX_LENGTH); inglese = l == "en" || (l != "it" && !inizia(loc, L"it"));
    // Il primo nome serve all'installazione, per sapere se Vertex è aperto (AppMutex in installa.iss). Il secondo a non aprirne due.
    CreateMutexW(nullptr, FALSE, L"VertexApp"); HANDLE sola = CreateMutexW(nullptr, FALSE, (L"VertexApp-" + std::to_wstring(porta)).c_str()); if (sola && GetLastError() == ERROR_ALREADY_EXISTS && giaAperta()) return 0;
    WNDCLASSEXW c = { sizeof c }; c.lpfnWndProc = tratta; c.hInstance = h; c.lpszClassName = CLASSE; c.hCursor = LoadCursorW(nullptr, IDC_ARROW); c.hIcon = LoadIconW(h, MAKEINTRESOURCEW(1)); c.hIconSm = (HICON)LoadImageW(h, MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), 0); RegisterClassExW(&c);
    SHCreateDirectoryExW(nullptr, (dati + L"\\finestra").c_str(), nullptr); finestra = CreateWindowExW(0, CLASSE, L"Vertex", WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT, 900, 700, nullptr, nullptr, h, nullptr); if (!finestra) return 1;
    SetPropW(finestra, PORTA, (HANDLE)(INT_PTR)porta); dpi = GetDpiForWindow(finestra); nuovoCarattere(); bool sc = tema == "scuro" || (tema == "sistema" && temaScuroDiWindows()); colora(sc ? RGB(11, 23, 33) : RGB(232, 244, 253));
    HMENU menu = GetSystemMenu(finestra, FALSE); AppendMenuW(menu, MF_SEPARATOR, 0, nullptr); AppendMenuW(menu, MF_STRING, V_BROWSER, T(L"Apri nel browser", L"Open in the browser")); AppendMenuW(menu, MF_STRING, V_DATI, T(L"Mostra la cartella dei dati", L"Show the data folder"));
    mettiAlPosto(); avvia(); if (!esco) creaPagina();
    MSG m; while (GetMessageW(&m, nullptr, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); } return 0;
}
