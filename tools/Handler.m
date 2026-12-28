#import <SafariServices/SafariServices.h>
#import <AppKit/AppKit.h>
#import "ClipTransport.h"

// Only a user action in the extension popup sends this request. Route it to
// this exact containing bundle, never to an arbitrary URL handler.
@interface ShelfHandler: NSObject <NSExtensionRequestHandling>
@end
@implementation ShelfHandler
- (void)beginRequestWithExtensionContext:(NSExtensionContext *)context {
    NSExtensionItem *input = context.inputItems.firstObject;
    id message = input.userInfo[SFExtensionMessageKey];
    id raw = [message isKindOfClass:NSDictionary.class] ? message[@"address"] : nil;
    void (^complete)(BOOL) = ^(BOOL ok){
        NSExtensionItem *output = [NSExtensionItem new];
        output.userInfo = @{SFExtensionMessageKey: @{@"opened": @(ok)}};
        [context completeRequestReturningItems:@[output] completionHandler:nil];
    };
    NSURL *url = nil;
    if ([message isKindOfClass:NSDictionary.class] && message[@"transfer"]) {
        NSURL *where = [NSFileManager.defaultManager.temporaryDirectory URLByAppendingPathComponent:@"PaperLedgeTransfer" isDirectory:YES];
        if (!StorePart(message,where,&url)) { complete(NO); return; }
        if (!url) {
            NSExtensionItem *output = [NSExtensionItem new];
            output.userInfo = @{SFExtensionMessageKey: @{@"received": @YES}};
            [context completeRequestReturningItems:@[output] completionHandler:nil];
            return;
        }
    } else {
        if (![raw isKindOfClass:NSString.class] || [raw length] > 500000 ||
            ![raw hasPrefix:@"elvet-paperledge://capture#"]) { complete(NO); return; }
        url = [NSURL URLWithString:raw];
    }
    NSURL *app = [[[[NSBundle mainBundle] bundleURL] URLByDeletingLastPathComponent] URLByDeletingLastPathComponent];
    app = [app URLByDeletingLastPathComponent];
    if (!url || ![app.pathExtension isEqualToString:@"app"]) { complete(NO); return; }
    NSWorkspaceOpenConfiguration *config = [NSWorkspaceOpenConfiguration configuration];
    [[NSWorkspace sharedWorkspace] openURLs:@[url] withApplicationAtURL:app configuration:config
      completionHandler:^(NSRunningApplication *running, NSError *error){ complete(running && !error); }];
}
@end
