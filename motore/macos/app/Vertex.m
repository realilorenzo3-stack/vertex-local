// Vertex.app: una finestra con l'interfaccia di Vertex. Avvia il programma (Node, dentro l'app), lo mostra e lo chiude quando si esce.
// L'interfaccia è la stessa del browser: qui c'è solo ciò che una pagina non può fare da sé (menu, scelta dei file, conferme, uscita).
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

@interface Vertex : NSObject <NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate>
@property NSWindow * finestra; @property WKWebView * pagina; @property NSTextField * avviso; @property NSTask * programma; @property NSPipe * filo;
@property NSURL * base; @property id<NSObject> attivita; @property BOOL esco; @property BOOL aperto; @property NSDate * inizio;
@end

// Italiano o inglese, con la stessa regola del programma: quella scelta in Impostazioni, altrimenti quella del Mac. Si decide all'avvio: chi la cambia la ritrova nei menu alla prossima apertura.
static NSString * L(NSString * it, NSString * en) {
    static BOOL italiano; static dispatch_once_t una; dispatch_once(&una, ^{
        NSDictionary * amb = NSProcessInfo.processInfo.environment; NSString * d = amb[@"VERTEX_DATA"]; if (!d.length) d = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/Vertex"];
        NSData * f = [NSData dataWithContentsOfFile:[d stringByAppendingPathComponent:@"settings.json"]]; id j = f ? [NSJSONSerialization JSONObjectWithData:f options:0 error:nil] : nil, scelta = [j isKindOfClass:NSDictionary.class] ? j[@"lingua"] : nil;
        NSString * l = amb[@"VERTEX_LINGUA"]; if (!l.length) l = [scelta isEqual:@"it"] || [scelta isEqual:@"en"] ? scelta : NSLocale.preferredLanguages.firstObject ?: @""; italiano = [l isEqual:@"it"] || [l hasPrefix:@"it-"] || [l hasPrefix:@"it_"]; });
    return italiano ? it : en;
}

@implementation Vertex
// Anche mentre l'app aspetta di uscire o mostra un avviso: la coda principale in quei momenti può essere ferma.
+ (NSArray *)sempre { return @[NSDefaultRunLoopMode, NSModalPanelRunLoopMode, NSEventTrackingRunLoopMode]; }
- (NSMenuItem *)voce:(NSString *)t azione:(SEL)a tasto:(NSString *)k { return [[NSMenuItem alloc] initWithTitle:t action:a keyEquivalent:k]; }
- (void)menu {
    NSMenu * barra = [NSMenu new]; NSApp.mainMenu = barra;
    void (^gruppo)(NSString *, NSArray<NSMenuItem *> *) = ^(NSString * nome, NSArray<NSMenuItem *> * voci) { NSMenuItem * v = [NSMenuItem new]; NSMenu * m = [[NSMenu alloc] initWithTitle:nome]; for (NSMenuItem * x in voci) [m addItem:x]; v.submenu = m; [barra addItem:v]; };
    NSMenuItem * altri = [self voce:L(@"Nascondi altre", @"Hide Others") azione:@selector(hideOtherApplications:) tasto:@"h"]; altri.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    NSMenuItem * rifai = [self voce:L(@"Ripristina", @"Redo") azione:@selector(redo:) tasto:@"z"]; rifai.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    gruppo(@"Vertex", @[[self voce:L(@"Informazioni su Vertex", @"About Vertex") azione:@selector(orderFrontStandardAboutPanel:) tasto:@""], NSMenuItem.separatorItem, [self voce:L(@"Impostazioni…", @"Settings…") azione:@selector(impostazioni:) tasto:@","], [self voce:L(@"Apri nel browser", @"Open in Browser") azione:@selector(browser:) tasto:@"b"], [self voce:L(@"Mostra i dati nel Finder", @"Show Data in Finder") azione:@selector(dati:) tasto:@""], NSMenuItem.separatorItem,
        [self voce:L(@"Nascondi Vertex", @"Hide Vertex") azione:@selector(hide:) tasto:@"h"], altri, NSMenuItem.separatorItem, [self voce:L(@"Esci da Vertex", @"Quit Vertex") azione:@selector(terminate:) tasto:@"q"]]);
    gruppo(@"Chat", @[[self voce:L(@"Nuova chat", @"New Chat") azione:@selector(nuova:) tasto:@"n"], [self voce:L(@"Cerca chat e azioni", @"Search Chats and Actions") azione:@selector(cerca:) tasto:@"k"], [self voce:L(@"Modelli", @"Models") azione:@selector(modelli:) tasto:@""]]);
    gruppo(L(@"Modifica", @"Edit"), @[[self voce:L(@"Annulla", @"Undo") azione:@selector(undo:) tasto:@"z"], rifai, NSMenuItem.separatorItem, [self voce:L(@"Taglia", @"Cut") azione:@selector(cut:) tasto:@"x"], [self voce:L(@"Copia", @"Copy") azione:@selector(copy:) tasto:@"c"], [self voce:L(@"Incolla", @"Paste") azione:@selector(paste:) tasto:@"v"], [self voce:L(@"Seleziona tutto", @"Select All") azione:@selector(selectAll:) tasto:@"a"]]);
    gruppo(L(@"Vista", @"View"), @[[self voce:L(@"Ricarica", @"Reload") azione:@selector(ricarica:) tasto:@"r"], [self voce:L(@"Ingrandisci", @"Zoom In") azione:@selector(piu:) tasto:@"+"], [self voce:L(@"Riduci", @"Zoom Out") azione:@selector(meno:) tasto:@"-"], [self voce:L(@"Dimensioni reali", @"Actual Size") azione:@selector(reali:) tasto:@"0"]]);
    NSMenuItem * chiudi = [self voce:L(@"Chiudi", @"Close") azione:@selector(performClose:) tasto:@"w"], * riduci = [self voce:L(@"Contrai", @"Minimize") azione:@selector(performMiniaturize:) tasto:@"m"]; gruppo(L(@"Finestra", @"Window"), @[riduci, chiudi]); NSApp.windowsMenu = barra.itemArray.lastObject.submenu;
}
- (void)pagina:(NSString *)js { [self.finestra makeKeyAndOrderFront:nil]; [self.pagina evaluateJavaScript:js completionHandler:nil]; }
- (void)nuova:(id)x { [self pagina:@"document.getElementById('nuova').click()"]; }
- (void)cerca:(id)x { [self pagina:@"document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))"]; }
- (void)modelli:(id)x { [self pagina:@"location.hash = '#/modelli'"]; }
- (void)impostazioni:(id)x { [self pagina:@"location.hash = '#/impostazioni'"]; }
- (NSString *)cartellaDati { NSString * d = NSProcessInfo.processInfo.environment[@"VERTEX_DATA"]; return d.length ? d : [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/Vertex"]; }

- (void)applicationDidFinishLaunching:(NSNotification *)n {
    [self menu];
    NSString * porta = NSProcessInfo.processInfo.environment[@"VERTEX_PORT"]; self.base = [NSURL URLWithString:[NSString stringWithFormat:@"http://127.0.0.1:%d/", porta.intValue > 0 ? porta.intValue : 47800]];
    self.finestra = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1180, 780) styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable backing:NSBackingStoreBuffered defer:NO];
    self.finestra.title = @"Vertex"; self.finestra.minSize = NSMakeSize(420, 420); self.finestra.releasedWhenClosed = NO; self.finestra.delegate = self; [self.finestra center]; self.finestra.frameAutosaveName = @"Vertex";
    WKWebViewConfiguration * c = [WKWebViewConfiguration new]; [c.preferences setValue:@YES forKey:@"developerExtrasEnabled"];
    self.pagina = [[WKWebView alloc] initWithFrame:self.finestra.contentView.bounds configuration:c]; self.pagina.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable; self.pagina.navigationDelegate = self; self.pagina.UIDelegate = self; self.pagina.hidden = YES; [self.finestra.contentView addSubview:self.pagina];
    self.avviso = [NSTextField wrappingLabelWithString:L(@"Avvio Vertex…", @"Starting Vertex…")]; self.avviso.alignment = NSTextAlignmentCenter; self.avviso.textColor = NSColor.secondaryLabelColor; self.avviso.frame = NSMakeRect(60, NSMidY(self.finestra.contentView.bounds) - 60, NSWidth(self.finestra.contentView.bounds) - 120, 120); self.avviso.autoresizingMask = NSViewWidthSizable | NSViewMinYMargin | NSViewMaxYMargin; [self.finestra.contentView addSubview:self.avviso];
    [self.finestra makeKeyAndOrderFront:nil]; [NSApp activateIgnoringOtherApps:YES];
    // Senza questa richiesta macOS rallenta l'app quando è nascosta, e con lei il modello che sta scrivendo. Il Mac può comunque andare in stop.
    self.attivita = [NSProcessInfo.processInfo beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"Il modello può essere al lavoro"];
    [self avvia];
}
- (void)avvia {
    NSString * r = NSBundle.mainBundle.resourcePath, * registri = [self.cartellaDati stringByAppendingPathComponent:@"logs"], * f = [registri stringByAppendingPathComponent:@"app.log"];
    // Fino alla 0.6.0 si chiamava Nocciolo: i dati li sposta il programma (src/trasloco.ts). Il vecchio registro dell'app, che si riscrive a ogni avvio, lascerebbe indietro una cartella vuota.
    if (!NSProcessInfo.processInfo.environment[@"VERTEX_DATA"].length) [NSFileManager.defaultManager removeItemAtPath:[NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/Nocciolo/logs/app.log"] error:nil];
    [NSFileManager.defaultManager createDirectoryAtPath:registri withIntermediateDirectories:YES attributes:nil error:nil]; [NSFileManager.defaultManager createFileAtPath:f contents:nil attributes:nil];
    NSTask * t = self.programma = [NSTask new]; t.executableURL = [NSURL fileURLWithPath:[r stringByAppendingPathComponent:@"node/node"]]; t.arguments = @[[r stringByAppendingPathComponent:@"vertex/bin/vertex.js"], @"server"]; t.currentDirectoryURL = [NSURL fileURLWithPath:NSHomeDirectory()];
    NSMutableDictionary * e = NSProcessInfo.processInfo.environment.mutableCopy; e[@"VERTEX_APP"] = @"1"; t.environment = e; t.qualityOfService = NSQualityOfServiceUserInitiated;
    // Il programma tiene un capo del filo: se l'app si chiude, anche male, se ne accorge e si chiude da solo.
    self.filo = [NSPipe pipe]; t.standardInput = self.filo; NSFileHandle * reg = [NSFileHandle fileHandleForWritingAtPath:f]; t.standardOutput = reg; t.standardError = reg;
    __weak Vertex * io = self; t.terminationHandler = ^(NSTask * x) { [io performSelectorOnMainThread:@selector(finito:) withObject:x waitUntilDone:NO modes:Vertex.sempre]; };
    NSError * err; if (![t launchAndReturnError:&err]) return [self guasto:err.localizedDescription]; self.inizio = NSDate.date; [self aspetta];
}
- (void)aspetta {
    NSMutableURLRequest * q = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:@"api/state" relativeToURL:self.base]]; q.timeoutInterval = 5;
    [[NSURLSession.sharedSession dataTaskWithRequest:q completionHandler:^(NSData * d, NSURLResponse * s, NSError * e) { dispatch_async(dispatch_get_main_queue(), ^{
        if (self.aperto || self.esco) return; NSDictionary * j = d ? [NSJSONSerialization JSONObjectWithData:d options:0 error:nil] : nil;
        if ([j isKindOfClass:NSDictionary.class] && [j[@"app"] isEqual:@"vertex"]) { self.aperto = YES; [self.pagina loadRequest:[NSURLRequest requestWithURL:self.base]]; return; }
        if (-self.inizio.timeIntervalSinceNow > 40) return [self guasto:L(@"Il programma non risponde.", @"The program isn’t responding.")];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC / 10), dispatch_get_main_queue(), ^{ [self aspetta]; }); }); }] resume];
}
// Se Vertex era già aperto dal terminale il programma finisce subito con esito 0: si usa quello, e uscendo non lo si chiude.
// Se poi quello si chiude, la finestra resterebbe vuota: ogni tre secondi si guarda se c'è ancora, e al secondo silenzio si riparte da soli.
- (void)sorveglia:(int)silenzi {
    if (self.programma || self.esco) return; NSMutableURLRequest * q = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:@"api/state" relativeToURL:self.base]]; q.timeoutInterval = 20;
    [[NSURLSession.sharedSession dataTaskWithRequest:q completionHandler:^(NSData * d, NSURLResponse * s, NSError * e) { dispatch_async(dispatch_get_main_queue(), ^{
        if (self.programma || self.esco) return; int n = d ? 0 : silenzi + 1; if (n >= 2) { self.aperto = NO; return [self avvia]; }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [self sorveglia:n]; }); }); }] resume];
}
- (void)finito:(NSTask *)t { if (self.esco) { [NSApp replyToApplicationShouldTerminate:YES]; return; } if (t == self.programma) { self.programma = nil; if (t.terminationStatus == 0 && t.terminationReason == NSTaskTerminationReasonExit) return [self sorveglia:0]; self.aperto = NO; [self guasto:L(@"Il programma si è chiuso.", @"The program closed.")]; } }
- (void)guasto:(NSString *)perche {
    if (self.esco) return; self.esco = YES; NSAlert * a = [NSAlert new]; a.messageText = L(@"Vertex non è partito o si è fermato", @"Vertex didn’t start, or it stopped"); NSString * f = [self.cartellaDati stringByAppendingPathComponent:@"logs/app.log"], * r = [[NSString stringWithContentsOfFile:f encoding:NSUTF8StringEncoding error:nil] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    a.informativeText = [NSString stringWithFormat:@"%@\n\n%@", perche, r.length > 600 ? [r substringFromIndex:r.length - 600] : r ?: @""]; [a addButtonWithTitle:L(@"Riprova", @"Try Again")]; [a addButtonWithTitle:L(@"Esci", @"Quit")];
    if ([a runModal] == NSAlertFirstButtonReturn) { self.esco = NO; if (self.programma.running) { self.programma.terminationHandler = nil; [self.programma terminate]; [self.programma waitUntilExit]; } [self avvia]; } else [NSApp terminate:nil];
}
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)s {
    self.esco = YES; if (!self.programma.running) return NSTerminateNow;
    // Il programma salva la memoria della chat e chiude il motore: di solito meno di un secondo, al massimo 20.
    self.pagina.hidden = YES; self.avviso.stringValue = L(@"Salvo e chiudo…", @"Saving and closing…"); self.avviso.hidden = NO; [self.programma terminate];
    [self performSelector:@selector(basta) withObject:nil afterDelay:20 inModes:Vertex.sempre]; return NSTerminateLater;
}
- (void)basta { [NSApp replyToApplicationShouldTerminate:YES]; }
- (BOOL)applicationShouldHandleReopen:(NSApplication *)s hasVisibleWindows:(BOOL)v { [self.finestra makeKeyAndOrderFront:nil]; return YES; }
- (BOOL)applicationSupportsSecureRestorableState:(NSApplication *)s { return YES; }

- (void)browser:(id)s { [NSWorkspace.sharedWorkspace openURL:self.base]; }
- (void)dati:(id)s { [NSWorkspace.sharedWorkspace openURL:[NSURL fileURLWithPath:self.cartellaDati]]; }
- (void)ricarica:(id)s { [self.pagina loadRequest:[NSURLRequest requestWithURL:self.base]]; }
- (void)piu:(id)s { self.pagina.pageZoom = MIN(3, self.pagina.pageZoom * 1.1); } - (void)meno:(id)s { self.pagina.pageZoom = MAX(.5, self.pagina.pageZoom / 1.1); } - (void)reali:(id)s { self.pagina.pageZoom = 1; }

- (void)webView:(WKWebView *)w didFinishNavigation:(WKNavigation *)n { self.avviso.hidden = YES; self.pagina.hidden = NO; [self.finestra makeFirstResponder:self.pagina]; }
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w { [self ricarica:nil]; }
// Dentro la finestra resta solo Vertex: i collegamenti ad altri siti si aprono nel browser.
- (BOOL)mio:(NSURL *)u { return [u.host isEqual:self.base.host] && [u.port isEqual:self.base.port]; }
- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))d {
    NSURL * u = a.request.URL; if ([self mio:u] || [u.scheme isEqual:@"about"] || [u.scheme isEqual:@"blob"]) return d(WKNavigationActionPolicyAllow);
    if ([@[@"http", @"https", @"mailto"] containsObject:u.scheme.lowercaseString ?: @""] && a.navigationType == WKNavigationTypeLinkActivated) [NSWorkspace.sharedWorkspace openURL:u]; d(WKNavigationActionPolicyCancel);
}
- (WKWebView *)webView:(WKWebView *)w createWebViewWithConfiguration:(WKWebViewConfiguration *)c forNavigationAction:(WKNavigationAction *)a windowFeatures:(WKWindowFeatures *)f { NSURL * u = a.request.URL; if ([@[@"http", @"https", @"mailto"] containsObject:u.scheme.lowercaseString ?: @""]) [NSWorkspace.sharedWorkspace openURL:u]; return nil; }
- (void)webView:(WKWebView *)w runJavaScriptAlertPanelWithMessage:(NSString *)m initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(void))d { NSAlert * a = [NSAlert new]; a.messageText = m; [a beginSheetModalForWindow:self.finestra completionHandler:^(NSModalResponse r) { d(); }]; }
- (void)webView:(WKWebView *)w runJavaScriptConfirmPanelWithMessage:(NSString *)m initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(BOOL))d { NSAlert * a = [NSAlert new]; a.messageText = m; [a addButtonWithTitle:@"OK"]; [a addButtonWithTitle:L(@"Annulla", @"Cancel")]; [a beginSheetModalForWindow:self.finestra completionHandler:^(NSModalResponse r) { d(r == NSAlertFirstButtonReturn); }]; }
- (void)webView:(WKWebView *)w runOpenPanelWithParameters:(WKOpenPanelParameters *)p initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(NSArray<NSURL *> *))d { NSOpenPanel * o = [NSOpenPanel openPanel]; o.allowsMultipleSelection = p.allowsMultipleSelection; o.canChooseDirectories = p.allowsDirectories; [o beginSheetModalForWindow:self.finestra completionHandler:^(NSModalResponse r) { d(r == NSModalResponseOK ? o.URLs : nil); }]; }
@end

int main(void) { @autoreleasepool { NSApplication * a = NSApplication.sharedApplication; static Vertex * n; n = [Vertex new]; a.delegate = n; a.activationPolicy = NSApplicationActivationPolicyRegular; [a run]; } return 0; }
