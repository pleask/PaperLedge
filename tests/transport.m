#import "../tools/ClipTransport.h"

// Run after the WebKit suite. Use the actual popup's messages and the same
// native transport implementation compiled into the app extension.
int main(void) {
    @autoreleasepool {
        NSFileManager *fm = NSFileManager.defaultManager;
        NSURL *dir = [fm.temporaryDirectory URLByAppendingPathComponent:NSUUID.UUID.UUIDString];
        for (NSString *name in @[@"webkit-message", @"webkit-large"]) {
            NSData *raw = [NSData dataWithContentsOfFile:[NSString stringWithFormat:@"work/%@.json",name]];
            if (!raw) return 1;
            NSArray *parts=[NSJSONSerialization JSONObjectWithData:raw options:0 error:nil];
            NSURL *file = nil;
            if (!parts.count) return 2;
            NSMutableDictionary *bad = [parts.firstObject mutableCopy];
            bad[@"transfer"]=@"../../escape";
            if (StorePart(bad,dir,&file)) return 3;
            bad[@"transfer"]=NSUUID.UUID.UUIDString;
            bad[@"index"]=@1;
            if (StorePart(bad,dir,&file)) return 4;
            for (NSDictionary *part in parts) {
                if (!StorePart(part,dir,&file)) return 5;
            }
            if (![file.pathExtension isEqualToString:@"shelfclip"]) return 6;
            NSData *content = [NSData dataWithContentsOfURL:file];
            NSDictionary *clip = [NSJSONSerialization JSONObjectWithData:content options:0 error:nil];
            if (![clip[@"format"] isEqualToString:@"paperledge/1"])return 7;
            if (parts.count>1) {
                if (![clip[@"snapshot"][@"html"] containsString:@"Last cell"])return 8;
                if (StorePart(parts.lastObject,dir,&file))return 9;
            } else if (![content isEqualToData:[NSData dataWithContentsOfFile:@"work/webkit-snapshot.shelfclip"]])return 10;
        }
        [fm removeItemAtURL:dir error:nil];
        printf("Native clip assembly verified for one and multiple WebKit messages.\n");
    }
    return 0;
}
