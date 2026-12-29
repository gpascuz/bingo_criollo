# Reglas ProGuard para Ktor y BouncyCastle
-keep class io.ktor.** { *; }
-keep class org.bouncycastle.** { *; }
-dontwarn io.ktor.**
-dontwarn org.slf4j.**
-dontwarn org.bouncycastle.**
