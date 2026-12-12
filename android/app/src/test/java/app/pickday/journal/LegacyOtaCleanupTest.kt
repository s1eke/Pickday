package app.pickday.journal

import java.nio.file.FileSystemException
import java.nio.file.Files
import java.nio.file.LinkOption
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assume.assumeNoException
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LegacyOtaCleanupTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test
    fun clearsOnlyRetiredBundlesAndCanRunAgain() {
        val files = tmp.root.toPath()
        val cache = files.resolve("pickday_ota")
        val journal = tmp.newFile("journal").apply { writeText("keep") }
        for (folder in listOf("blobs", "tmp", "releases/active", "releases/staged")) {
            Files.createDirectories(cache.resolve(folder)).resolve("index.html").toFile().writeText("old")
        }

        repeat(2) { LegacyOtaCleanup.deleteCache(files) }

        assertFalse(Files.exists(cache))
        assertEquals("keep", journal.readText())
    }

    @Test
    fun neverFollowsLinksToOtherAppData() {
        val files = tmp.root.toPath()
        val cache = files.resolve("pickday_ota")
        val other = Files.createDirectory(files.resolve("photos"))
        val photo = other.resolve("image").toFile().apply { writeText("keep") }

        try {
            Files.createSymbolicLink(Files.createDirectory(cache).resolve("alias"), other)
        } catch (e: FileSystemException) {
            // Windows 开发机可能没有创建符号链接的权限。
            assumeNoException(e)
        }
        LegacyOtaCleanup.deleteCache(files)
        Files.createSymbolicLink(cache, other)
        LegacyOtaCleanup.deleteCache(files)

        assertFalse(Files.exists(cache, LinkOption.NOFOLLOW_LINKS))
        assertEquals("keep", photo.readText())
    }
}
