# Stores the photo of a bike and a small copy of it.
class ResizePhotoJob < ApplicationJob
  UPLOADS_FOLDER = Rails.root.join("storage/uploads")
  PHOTOS_FOLDER = Rails.root.join("storage/photos")

  queue_as :slow

  def perform(bike, photo_name, size)
    photo = File.binread(UPLOADS_FOLDER.join(photo_name))
    File.binwrite(PHOTOS_FOLDER.join("#{bike.id}.jpg"), photo)

    system("magick -version", exception: true)
    system("magick storage/photos/#{bike.id}.jpg -resize #{size} storage/photos/#{bike.id}-small.jpg", exception: true)
  end
end
