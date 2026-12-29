import React from 'react'

const Map = () => {
    return (
        <>
            <section className='map'>
                <div className="container">
                    <h2 className='primary-heading map__heading'>Our Location</h2>
                    <div className="map__content">
                        <div className='map__skyturf'>
                            <iframe
                                src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3677.4504211243616!2d91.3092130743611!3d22.82281942375506!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x37535b00459c906b%3A0x92426223b8ac4e83!2sMusapur%20Turf%20%26%20Swimming!5e0!3m2!1sen!2sbd!4v1798569917711!5m2!1sen!2sbd"
                                width="100%"
                                height="100%"
                                style={{ border: 0 }}
                                allowFullScreen=""
                                loading="lazy"
                                referrerPolicy="no-referrer-when-downgrade"
                                className='map__map'
                            ></iframe>
                            <h3 className='our-turfs__turf-name'>Musapur Turf & Swimming</h3>
                            <p className='our-turfs__turf-text'>The Home of Football in Musapur</p>
                        </div>

                    </div>
                </div>
            </section>
        </>
    )
}

export default Map