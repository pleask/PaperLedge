#import <Foundation/Foundation.h>
#import <sys/stat.h>
#import <fcntl.h>
#import <unistd.h>

// Only the containing extension chooses the directory. The sender supplies
// a UUID, never a path. Separate processes may handle successive requests.
static BOOL StorePart(NSDictionary *message, NSURL *directory, NSURL **complete) {
    const NSUInteger unit = 192 * 1024;
    if (![message[@"transfer"] isKindOfClass:NSString.class] ||
        ![message[@"chunk"] isKindOfClass:NSString.class] ||
        ![message[@"index"] isKindOfClass:NSNumber.class] ||
        ![message[@"count"] isKindOfClass:NSNumber.class]) return NO;
    NSUUID *key = [[NSUUID alloc] initWithUUIDString:message[@"transfer"]];
    NSUInteger index = [message[@"index"] unsignedIntegerValue];
    NSUInteger count = [message[@"count"] unsignedIntegerValue];
    if (!key || count < 1 || count > 160 || index >= count ||
        [message[@"chunk"] length] > 4 * unit / 3) return NO;
    NSData *part = [[NSData alloc] initWithBase64EncodedString:message[@"chunk"] options:0];
    if (!part.length || part.length > unit || (index+1 < count && part.length != unit)) return NO;
    NSFileManager *fm = NSFileManager.defaultManager;
    if (![fm createDirectoryAtURL:directory withIntermediateDirectories:YES
           attributes:@{NSFilePosixPermissions:@0700} error:nil]) return NO;
    if (!index) {
        for (NSURL *old in [fm contentsOfDirectoryAtURL:directory
             includingPropertiesForKeys:@[NSURLContentModificationDateKey] options:0 error:nil]) {
            if (![@[@"shelfclip", @"part"] containsObject:old.pathExtension] ||
                ![[NSUUID alloc] initWithUUIDString:old.lastPathComponent.stringByDeletingPathExtension]) continue;
            NSDate *date = nil;
            if ([old getResourceValue:&date forKey:NSURLContentModificationDateKey error:nil]
                && date && date.timeIntervalSinceNow < -3600) [fm removeItemAtURL:old error:nil];
        }
    }
    NSURL *base = [directory URLByAppendingPathComponent:key.UUIDString];
    NSURL *tmp = [base URLByAppendingPathExtension:@"part"];
    int fd = open(tmp.fileSystemRepresentation, O_WRONLY | O_NOFOLLOW | O_APPEND | O_NONBLOCK |
                  (index ? 0 : (O_CREAT|O_EXCL)), 0600);
    if (fd < 0) return NO;
    struct stat st;
    BOOL ok = fstat(fd,&st) == 0 && S_ISREG(st.st_mode) && st.st_nlink == 1 &&
              st.st_size == (off_t)(index*unit) && write(fd,part.bytes,part.length) == (ssize_t)part.length;
    close(fd);
    if (!ok) return NO;
    if (index+1 == count) {
        NSURL *dest = [base URLByAppendingPathExtension:@"shelfclip"];
        if (![fm moveItemAtURL:tmp toURL:dest error:nil]) return NO;
        *complete = dest;
    }
    return YES;
}
